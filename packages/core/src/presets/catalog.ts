// presets/catalog.ts: the presets a talk can name (built-ins plus the spine's presets member,
// B1.7) and lowerPresetStep, which expands one {sel, preset, params?, dur?} build step.
// Talk presets shadow built-ins of the same id; bad talk documents are reported, never thrown.
import { expandPreset, type ExpandResult } from './expand.ts';
import { parsePreset, type Preset } from './schema.ts';

export type PresetScope = 'builtin' | 'talk';
export interface CatalogEntry { doc: Preset; scope: PresetScope }
export type PresetCatalog = ReadonlyMap<string, CatalogEntry>;
export interface CatalogResult { catalog: PresetCatalog; problems: string[]; notes: string[] }

/** A build step that names a preset instead of an effect. */
export interface PresetStep {
  sel: string;
  preset: string;
  params?: unknown;
  /** Checked by lowerPresetStep: build steps type dur as unknown, so a string can arrive here. */
  dur?: unknown;
  [key: string]: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function isPresetStep(step: unknown): step is PresetStep {
  return isRecord(step) && typeof step.sel === 'string' && typeof step.preset === 'string';
}

type TalkEntry = { id: string; doc: Preset | null; problems: string[] };

function parseTalkPreset(id: string, raw: unknown): TalkEntry {
  const { preset, problems } = parsePreset(raw);
  const at = (p: string) => (p.startsWith('preset:') ? `presets.${id}${p.slice('preset'.length)}` : `presets.${id}.${p}`);
  if (!preset) return { id, doc: null, problems: problems.map(at) };
  if (preset.id !== id) return { id, doc: null, problems: [at(`id: "${preset.id}" does not match its key "${id}"`)] };
  return { id, doc: preset, problems: [] };
}

/**
 * Builds the catalog from the talk's presets member and the built-in documents. Pass the raw
 * talk.json value (from JSON.parse), not spine.presets after parseSpine: zod's record rebuild
 * drops an own "__proto__" key silently, so that entry would never be reported.
 */
export function presetCatalog(raw: unknown, builtins: readonly Preset[]): CatalogResult {
  const base = builtins.map((doc): [string, CatalogEntry] => [doc.id, { doc, scope: 'builtin' }]);
  if (raw !== undefined && !isRecord(raw))
    return { catalog: new Map(base), problems: ['presets: is not an object of presets by id'], notes: [] };
  const builtinIds = new Set(builtins.map(b => b.id));
  const talk = Object.entries(raw ?? {}).map(([id, doc]) => parseTalkPreset(id, doc));
  const accepted = talk.flatMap(t => (t.doc ? [[t.id, { doc: t.doc, scope: 'talk' as const }] as const] : []));
  return {
    catalog: new Map([...base, ...accepted]),
    problems: talk.flatMap(t => t.problems),
    notes: accepted.filter(([id]) => builtinIds.has(id)).map(([id]) => `presets.${id}: shadows the built-in preset "${id}"`),
  };
}

/** Expands a preset step through the catalog; step params and dur override the preset's. */
export function lowerPresetStep(step: PresetStep, catalog: PresetCatalog): ExpandResult {
  const entry = catalog.get(step.preset);
  if (!entry) return { calls: null, problems: [`preset: "${step.preset}" is not a known preset`] };
  if (step.params !== undefined && !isRecord(step.params)) return { calls: null, problems: ['params: is not an object'] };
  if (step.dur !== undefined && !isFiniteNumber(step.dur)) return { calls: null, problems: ['dur: is not a number'] };
  return expandPreset(entry.doc, {
    ...(step.params !== undefined ? { params: step.params } : {}),
    ...(step.dur !== undefined ? { dur: step.dur } : {}),
  });
}
