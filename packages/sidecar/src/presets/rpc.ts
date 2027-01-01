// presets/rpc.ts: the presets.* read methods (docs/rpc.md "Presets") over PresetLibrary. The talk's
// presets member comes from talkPresets, which gives undefined when no talk is open, so list and
// the built-in and library scopes work without a talk. A talk.json that cannot be read (mid-save,
// say) counts as no talk presets, with the reason in the list problems.
import { expandPreset, parsePreset, type Preset } from '@sage/core';
import {
  MAX_PRESET_ID, PresetErrorCode, RpcError,
  type PresetSummary, type PresetWireScope, type PresetsExpandParams, type PresetsExpandResult,
  type PresetsGetParams, type PresetsGetResult, type PresetsListResult,
} from '../protocol.ts';
import type { PresetEntry, PresetLibrary } from './library.ts';

/** The open talk's raw talk.json presets member, or undefined with no talk open. May throw. */
export type TalkPresets = () => Promise<unknown>;

const TOO_LONG = `longer than ${MAX_PRESET_ID} characters`;

/** Drops entries whose id the result checker would refuse, so one long name cannot void the listing. */
function withinIdLimit(entries: PresetEntry[]): { kept: PresetEntry[]; problems: string[]; notes: string[] } {
  const long = entries.filter((e) => e.id.length > MAX_PRESET_ID);
  return {
    kept: entries.filter((e) => e.id.length <= MAX_PRESET_ID),
    problems: long.filter((e) => e.scope === 'talk').map((e) => `presets.${e.id}.id: ${TOO_LONG}`),
    notes: long.filter((e) => e.scope === 'library').map((e) => `${e.id}.sagepreset: skipped, id ${TOO_LONG}`),
  };
}

const invalid = (field: string, message: string) => new RpcError(PresetErrorCode.PresetInvalid, message, { problems: [`${field}: ${message}`] });

function summary({ id, scope, doc, path }: PresetEntry): PresetSummary {
  const { name, category, dur, description, made } = doc;
  return { id, scope, name, category, dur, ...(description === undefined ? {} : { description }), ...(made ? { made } : {}), ...(path ? { path } : {}) };
}

export class PresetReader {
  constructor(private readonly library: PresetLibrary, private readonly talkPresets: TalkPresets) {}

  async list(): Promise<PresetsListResult> {
    const { raw, problem } = await this.talk();
    const r = this.library.list(raw);
    const ok = withinIdLimit(r.entries);
    return {
      presets: ok.kept.map(summary),
      problems: [...(problem ? [problem] : []), ...r.problems, ...ok.problems],
      notes: [...r.notes, ...ok.notes],
    };
  }

  async get({ id, scope }: PresetsGetParams): Promise<PresetsGetResult> {
    const e = this.library.get(id, scope, scope === 'talk' ? (await this.talk()).raw : undefined);
    if (!e) throw invalid('id', `no ${scope} preset "${id}"`);
    return { id: e.id, scope: e.scope, doc: e.doc, ...(e.path ? { path: e.path } : {}) };
  }

  async expand(p: PresetsExpandParams): Promise<PresetsExpandResult> {
    const doc = p.doc === undefined ? (await this.get({ id: p.id!, scope: p.scope as PresetWireScope })).doc : this.draft(p.doc);
    return expandPreset(doc, { ...(p.params ? { params: p.params } : {}), ...(p.dur === undefined ? {} : { dur: p.dur }) });
  }

  private async talk(): Promise<{ raw: unknown; problem?: string }> {
    try {
      return { raw: await this.talkPresets() };
    } catch (e) {
      return { raw: undefined, problem: `talk.json: ${(e as Error).message}` };
    }
  }

  private draft(raw: unknown): Preset {
    const { preset, problems } = parsePreset(raw);
    if (preset) return preset;
    throw new RpcError(PresetErrorCode.PresetInvalid, `the draft is not a valid sage-preset/1 preset: ${problems.slice(0, 3).join('; ')}`, { problems });
  }
}
