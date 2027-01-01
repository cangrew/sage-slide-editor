// The animation step model (Direct Building B5a): one list of rows per beat or per element, merging
// the beat's build steps (talk.json, via SpineSnapshot) and the talk.cues JS rows in start order.
// The Timing section (A9.3) and the Animation pane (B6) read these rows. Pure: nothing is mutated.

import type { BUILD_EFFECTS } from '../../core/src/builds.ts';
import type { Preset } from '../../core/src/presets/schema.ts';
import type { Cue, CuesResult } from './cues-protocol.ts';
import type { SpineSnapshot } from './inspector.ts';

export type PresetCategory = Preset['category'];
export type CueLock = NonNullable<Cue['lock']>;

/** A declarative step of a beat's builds array. */
export interface BuildRow {
  origin: 'build';
  beat: string;
  /** The step's index in the beat's builds array (talk.json). */
  index: number;
  sel: string | null;
  /** Beat-relative start in seconds, or null when it is not known yet. */
  start: number | null;
  /** 'Appear' or 'Disappear' for an effect step, the preset name for a preset step. */
  label: string;
  preset?: string;
  category?: PresetCategory;
  /** A preset step naming a preset the resolved catalog does not have. */
  unknownPreset: boolean;
  /** A step with neither a known effect nor a string preset, kept so the pane can show and remove it. */
  invalid: boolean;
  step: unknown;
  /** The recorded build cue of this step, when the recorder ran it. */
  cue: Cue | null;
}

/** A recorded JS motion call (talk.cues origin 'js'). */
export interface JsRow {
  origin: 'js';
  beat: string;
  sel: string | null;
  method: string;
  start: number | null;
  label: string;
  /** Why the source cannot be edited here, or null. */
  lock: CueLock | null;
  /** A literal entrance or exit call that E6.1 can convert into a build step. */
  editable: boolean;
  cue: Cue;
}

export type AnimationRow = BuildRow | JsRow;

/**
 * The resolved preset catalog by name: core's presetCatalog (valid talk presets over the built-ins),
 * so an invalid talk entry is already dropped and a built-in of the same name shows through.
 */
export type KnownPresets = ReadonlyMap<string, PresetCategory>;

const EFFECT_LABELS: Readonly<Record<string, string>> = { in: 'Appear', show: 'Appear', out: 'Disappear', hide: 'Disappear' };
const MOVE_KEYS = ['dur', 'x', 'y', 'scale', 'blur', 'ease', 'stagger'] as const;
/** Mirrors core's BUILD_EFFECTS (checked at type level): the options each build effect carries. */
const EFFECT_KEYS = { in: MOVE_KEYS, out: MOVE_KEYS, show: [], hide: [] } as const satisfies typeof BUILD_EFFECTS;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The recorded start of a build step, else its t when it starts at the beat. */
function buildStart(step: Record<string, unknown>, cue: Cue | null): number | null {
  if (cue?.start != null) return cue.start;
  const atBeat = step.start === undefined || step.start === 'beat';
  return atBeat && typeof step.t === 'number' ? step.t : null;
}

function buildRow(known: KnownPresets, beat: string, index: number, step: unknown, cues: readonly Cue[]): BuildRow {
  const cue = cues.find((c) => c.origin === 'build' && c.beat === beat && c.build === index) ?? null;
  const fields = isRecord(step) ? step : {};
  const { sel, effect, preset } = fields;
  const start = buildStart(fields, cue);
  const base = { origin: 'build' as const, beat, index, sel: typeof sel === 'string' ? sel : null, start, step, cue, unknownPreset: false, invalid: false };
  const label = typeof effect === 'string' && Object.hasOwn(EFFECT_LABELS, effect) ? EFFECT_LABELS[effect] : undefined;
  if (label) return { ...base, label };
  if (typeof preset === 'string' && effect === undefined) {
    const category = known.get(preset);
    return { ...base, label: preset, preset, ...(category ? { category } : {}), unknownPreset: !known.has(preset) };
  }
  return { ...base, label: typeof effect === 'string' ? effect : 'Invalid step', invalid: true };
}

/** An unlocked in/out/show/hide call whose options all fit the matching build effect. */
function isConvertible(cue: Cue): boolean {
  if (cue.lock !== null || !Object.hasOwn(EFFECT_KEYS, cue.method)) return false;
  const keys: readonly string[] = EFFECT_KEYS[cue.method as keyof typeof EFFECT_KEYS];
  return Object.keys(cue.opts).every((k) => keys.includes(k));
}

function jsRow(cue: Cue): JsRow {
  return {
    origin: 'js', beat: cue.beat, sel: cue.sel, method: cue.method, start: cue.start, label: cue.method,
    lock: cue.lock, editable: isConvertible(cue), cue,
  };
}

/** Stable sort by start; rows without a start go last. */
const byStart = (rows: readonly AnimationRow[]): AnimationRow[] =>
  [...rows].sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));

/** Every row of one beat (`chapter.beat` ref), in start order. */
export function rowsForBeat(spine: SpineSnapshot, cues: CuesResult, ref: string, known: KnownPresets = new Map()): AnimationRow[] {
  const builds = spine.locate(ref)?.beat.builds ?? [];
  const steps = builds.map((step, i) => buildRow(known, ref, i, step, cues.cues));
  const js = cues.cues.filter((c) => c.origin === 'js' && c.beat === ref).map(jsRow);
  return byStart([...steps, ...js]);
}

/**
 * The rows that animate element `id`, beat by beat in talk order. One rule for both kinds: the row's
 * sel is exactly '#id', or its recorded cue targets '#id' (a list or class selector that ran).
 */
export function rowsForElement(spine: SpineSnapshot, cues: CuesResult, id: string, known: KnownPresets = new Map()): AnimationRow[] {
  const sel = `#${id}`;
  const matches = (r: AnimationRow) => r.sel === sel || (r.cue?.targets.includes(sel) ?? false);
  return spine.refs.flatMap((ref) => rowsForBeat(spine, cues, ref, known).filter(matches));
}
