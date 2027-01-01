// The animation step model (Direct Building B5a): one list of rows per beat or per element, merging
// the beat's build steps (talk.json, via SpineSnapshot) and the talk.cues JS rows in start order.
// The Timing section (A9.3) and the Animation pane (B6) read these rows. Pure: nothing is mutated.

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
  /** A preset step naming a preset neither the talk nor the known catalog has. */
  unknownPreset: boolean;
  step: Readonly<Record<string, unknown>>;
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

/** Known presets outside the talk's own presets member (built-ins, the library), by name. */
export type KnownPresets = ReadonlyMap<string, PresetCategory>;

const EFFECT_LABELS: Readonly<Record<string, string>> = { in: 'Appear', show: 'Appear', out: 'Disappear', hide: 'Disappear' };
const CONVERTIBLE_METHODS: readonly string[] = Object.keys(EFFECT_LABELS);
const CATEGORIES: readonly string[] = ['entrance', 'emphasis', 'exit', 'path'] satisfies readonly PresetCategory[];

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function talkCategory(spine: SpineSnapshot, name: string): PresetCategory | undefined {
  const doc = spine.presets[name];
  return isRecord(doc) && CATEGORIES.includes(doc.category as string) ? doc.category as PresetCategory : undefined;
}

function presetFields(spine: SpineSnapshot, known: KnownPresets, name: string) {
  const inTalk = Object.hasOwn(spine.presets, name);
  const category = inTalk ? talkCategory(spine, name) : known.get(name);
  return { preset: name, ...(category ? { category } : {}), unknownPreset: !inTalk && !known.has(name) };
}

/** The recorded start of a build step, else its t when it starts at the beat. */
function buildStart(step: Record<string, unknown>, cue: Cue | undefined): number | null {
  if (cue?.start != null) return cue.start;
  const atBeat = step.start === undefined || step.start === 'beat';
  return atBeat && typeof step.t === 'number' ? step.t : null;
}

function buildRow(spine: SpineSnapshot, known: KnownPresets, beat: string, index: number, step: unknown, cues: readonly Cue[]): BuildRow[] {
  if (!isRecord(step)) return [];
  const cue = cues.find((c) => c.origin === 'build' && c.beat === beat && c.build === index);
  const base = { origin: 'build' as const, beat, index, sel: typeof step.sel === 'string' ? step.sel : null, start: buildStart(step, cue), step };
  const effect = typeof step.effect === 'string' && Object.hasOwn(EFFECT_LABELS, step.effect) ? EFFECT_LABELS[step.effect] : undefined;
  if (effect) return [{ ...base, label: effect, unknownPreset: false }];
  if (typeof step.preset === 'string') return [{ ...base, label: step.preset, ...presetFields(spine, known, step.preset) }];
  return [];
}

function jsRow(cue: Cue): JsRow {
  return {
    origin: 'js', beat: cue.beat, sel: cue.sel, method: cue.method, start: cue.start, label: cue.method,
    lock: cue.lock, editable: cue.lock === null && CONVERTIBLE_METHODS.includes(cue.method), cue,
  };
}

/** Stable sort by start; rows without a start go last. */
const byStart = (rows: readonly AnimationRow[]): AnimationRow[] =>
  [...rows].sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));

/** Every row of one beat (`chapter.beat` ref), in start order. */
export function rowsForBeat(spine: SpineSnapshot, cues: CuesResult, ref: string, known: KnownPresets = new Map()): AnimationRow[] {
  const builds = spine.locate(ref)?.beat.builds ?? [];
  const steps = builds.flatMap((step, i) => buildRow(spine, known, ref, i, step, cues.cues));
  const js = cues.cues.filter((c) => c.origin === 'js' && c.beat === ref).map(jsRow);
  return byStart([...steps, ...js]);
}

/** The rows that animate element `id` (exact '#id' sel or target), beat by beat in talk order. */
export function rowsForElement(spine: SpineSnapshot, cues: CuesResult, id: string, known: KnownPresets = new Map()): AnimationRow[] {
  const sel = `#${id}`;
  const matches = (r: AnimationRow) => (r.origin === 'build' ? r.sel === sel : r.cue.targets.includes(sel));
  return spine.refs.flatMap((ref) => rowsForBeat(spine, cues, ref, known).filter(matches));
}
