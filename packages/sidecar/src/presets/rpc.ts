// presets/rpc.ts: the presets.* methods (docs/rpc.md "Presets") over PresetLibrary. Writes go only
// into the library folder; import and export carry text, so the main process owns every other file. The talk's
// presets member comes from talkPresets, which gives undefined when no talk is open, so list and
// the built-in and library scopes work without a talk. A talk.json that cannot be read (mid-save,
// say) counts as no talk presets, with the reason in the list problems.
import { expandPreset, parsePreset, type Preset } from '@sage/core';
import {
  MAX_PRESET_ID, MAX_PRESET_TEXT, PresetErrorCode, RpcError,
  type PresetSummary, type PresetWireScope, type PresetsExpandParams, type PresetsExpandResult,
  type PresetsExportResult, type PresetsGetParams, type PresetsGetResult, type PresetsImportParams,
  type PresetsListResult, type PresetsSaveParams, type PresetsWriteResult,
} from '../protocol.ts';
import { PRESET_EXT, PresetWriteError, canonical, type PresetEntry, type PresetLibrary } from './library.ts';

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

/** Refuses an id over MAX_PRESET_ID before anything is written (list would skip its file). */
function checkIdLength(raw: unknown): void {
  const id = typeof raw === 'object' && raw !== null ? (raw as { id?: unknown }).id : undefined;
  if (typeof id === 'string' && id.length > MAX_PRESET_ID) throw invalid('doc.id', TOO_LONG);
}

const parsedOrNull = (text: string): unknown => { try { return JSON.parse(text); } catch { return null; } };

const isFsError = (err: unknown): err is NodeJS.ErrnoException => err instanceof Error && typeof (err as NodeJS.ErrnoException).code === 'string';

/** A refused write as PresetInvalid, with parsePreset's problems when it has them; field names the param
 * (doc or text) for a refusal without them, and an fs failure in the library folder is a `library:` problem. */
function written(field: 'doc' | 'text', write: () => PresetEntry): PresetsWriteResult {
  try {
    const e = write();
    return { id: e.id, scope: 'library', doc: e.doc, path: e.path! };
  } catch (err) {
    if (isFsError(err)) throw invalid('library', err.message);
    if (!(err instanceof PresetWriteError)) throw err;
    throw new RpcError(PresetErrorCode.PresetInvalid, err.message, { problems: err.problems.length ? err.problems : [`${field}: ${err.message}`] });
  }
}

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

  save({ doc, replace }: PresetsSaveParams): PresetsWriteResult {
    checkIdLength(doc);
    return written('doc', () => this.library.save(doc, replace));
  }

  importText({ text }: PresetsImportParams): PresetsWriteResult {
    checkIdLength(parsedOrNull(text));
    return written('text', () => this.library.importText(text));
  }

  async exportText(p: PresetsGetParams): Promise<PresetsExportResult> {
    const text = canonical((await this.get(p)).doc);
    if (Buffer.byteLength(text, 'utf8') > MAX_PRESET_TEXT) throw invalid('id', 'the preset is larger than 64 KB');
    return { text, filename: `${p.id}${PRESET_EXT}` };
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
