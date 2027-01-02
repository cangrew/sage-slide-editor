// The animation step model (Direct Building B5a): one list of rows per beat or per element, merging
// the beat's build steps (talk.json, via SpineSnapshot) and the talk.cues JS rows in start order.
// The Timing section (A9.3) and the Animation pane (B6) read these rows. Pure: nothing is mutated.

import type { BUILD_EFFECTS, StepStart } from '../../core/src/builds.ts';
import type { MAX_SECONDS as CORE_MAX_SECONDS, Preset } from '../../core/src/presets/schema.ts';
import type { Cue, CuesResult } from './cues-protocol.ts';
import type { SpineSnapshot } from './inspector.ts';
import { jsonEqual } from './json.ts';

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

// Edit transforms: each takes a beat's builds array and returns a new plain JSON array for setBuilds.

export type Builds = readonly unknown[];
export type { StepStart };
type Step = Record<string, unknown>;

/** Mirrors core's MAX_SECONDS (checked at type level): the largest t or dur a step may carry. */
const MAX_SECONDS: typeof CORE_MAX_SECONDS = 60;
const EFFECT_OPTION_KEYS = ['x', 'y', 'scale', 'blur'] as const;
const ENTRANCE_EFFECTS: readonly unknown[] = ['in', 'show'];
const EXIT_EFFECTS: readonly unknown[] = ['out', 'hide'];

function checkFinite(v: number): number {
  if (!Number.isFinite(v)) throw new RangeError(`${v} is not a finite number`);
  return v;
}
const clampSeconds = (v: number): number => Math.min(MAX_SECONDS, Math.max(0, checkFinite(v)));
const asStep = (v: unknown): Step => (isRecord(v) ? v : {});

function checkIndex(builds: Builds, index: number, end = builds.length - 1): void {
  if (!Number.isInteger(index) || index < 0 || index > end) throw new RangeError(`no build step at index ${index}`);
}

/** A with step anchors at the beat when it is first, so the first row says beat (with a t, as core needs). */
export function resetFirst(builds: readonly unknown[]): unknown[] {
  const [first, ...rest] = builds;
  if (!isRecord(first) || first.start !== 'with') return [...builds];
  return [{ ...first, start: 'beat', ...(typeof first.t === 'number' ? {} : { t: 0 }) }, ...rest];
}

function updateStep(builds: Builds, index: number, update: (step: Step) => Step): unknown[] {
  checkIndex(builds, index);
  const target = builds[index];
  if (!isRecord(target)) throw new RangeError(`build step ${index} is not an object and can only be moved or removed`);
  return resetFirst(builds.map((s, i) => (i === index ? update(target) : s)));
}

/** Inserts step at index (default: the end). A step without start starts at the beat when first, else after the previous. */
export function addStep(builds: Builds, step: Step, index = builds.length): unknown[] {
  checkIndex(builds, index, builds.length);
  const start = step.start ?? (index === 0 ? 'beat' : 'after');
  const added = { ...step, start, t: step.t ?? 0 };
  return resetFirst([...builds.slice(0, index), added, ...builds.slice(index)]);
}

export function removeStep(builds: Builds, index: number): unknown[] {
  checkIndex(builds, index);
  return resetFirst(builds.filter((_, i) => i !== index));
}

export function moveStep(builds: Builds, from: number, to: number): unknown[] {
  checkIndex(builds, from);
  checkIndex(builds, to);
  const rest = builds.filter((_, i) => i !== from);
  return resetFirst([...rest.slice(0, to), builds[from], ...rest.slice(to)]);
}

/** A beat start needs its own t, so one is added (0) when the step has none. */
export function setStart(builds: Builds, index: number, start: StepStart): unknown[] {
  return updateStep(builds, index, (s) => ({ ...s, start, ...(start === 'beat' && typeof s.t !== 'number' ? { t: 0 } : {}) }));
}

/** Sets t and dur in place, clamped to 0..MAX_SECONDS; a null dur, or 0 on a preset step (core rejects it), uses the default. */
export function setTiming(builds: Builds, index: number, timing: { t?: number; dur?: number | null }): unknown[] {
  return updateStep(builds, index, (s) => {
    const next = timing.t === undefined ? s : { ...s, t: clampSeconds(timing.t) };
    if (timing.dur === undefined) return next;
    const dur = timing.dur === null ? 0 : clampSeconds(timing.dur);
    if (dur > 0 || (timing.dur !== null && s.preset === undefined)) return { ...next, dur };
    return Object.fromEntries(Object.entries(next).filter(([k]) => k !== 'dur'));
  });
}

function clampParam(value: unknown, def: Preset['params'][string] | undefined): unknown {
  if (typeof value !== 'number') return value;
  const v = checkFinite(value);
  return def?.type === 'number' ? Math.min(def.max ?? Infinity, Math.max(def.min ?? -Infinity, v)) : v;
}

/** Merges params into the step's params; a null value removes one, and numbers are clamped to defs. */
export function setParams(builds: Builds, index: number, params: Record<string, unknown>, defs: Preset['params'] = {}): unknown[] {
  return updateStep(builds, index, (s) => {
    const merged = { ...(isRecord(s.params) ? s.params : {}), ...params };
    const kept = Object.entries(merged).filter(([, v]) => v !== null).map(([k, v]) => [k, clampParam(v, defs[k])]);
    const { params: _old, ...rest } = s;
    return kept.length > 0 ? { ...s, params: Object.fromEntries(kept) } : rest;
  });
}

/** Swaps the step's effect or preset for preset, dropping the effect options and the old params. */
export function replacePreset(builds: Builds, index: number, preset: string, params?: Record<string, unknown>): unknown[] {
  return updateStep(builds, index, (s) => {
    const dropped = new Set<string>(['effect', 'params', ...EFFECT_OPTION_KEYS]);
    const kept = Object.fromEntries(Object.entries(s).filter(([k]) => !dropped.has(k)));
    return { ...kept, preset, ...(params ? { params } : {}) };
  });
}

/** Takes step index out of from and appends it, unchanged, to the to beat's builds. */
export function moveToBeat(from: Builds, to: Builds, index: number): { from: unknown[]; to: unknown[] } {
  checkIndex(from, index);
  return { from: removeStep(from, index), to: resetFirst([...to, from[index]]) };
}

function stepCategory(step: unknown, known: KnownPresets): 'entrance' | 'exit' | null {
  const { effect, preset } = asStep(step);
  if (ENTRANCE_EFFECTS.includes(effect)) return 'entrance';
  if (EXIT_EFFECTS.includes(effect)) return 'exit';
  const category = typeof preset === 'string' && effect === undefined ? known.get(preset) : undefined;
  return category === 'entrance' || category === 'exit' ? category : null;
}

const isKind = (kind: 'entrance' | 'exit', sel: string, known: KnownPresets) => (step: unknown) =>
  asStep(step).sel === sel && stepCategory(step, known) === kind;

/** The index of sel's first entrance step (in, show or an entrance preset), or -1. */
export const entranceOf = (builds: Builds, sel: string, known: KnownPresets): number => builds.findIndex(isKind('entrance', sel, known));

/** The index of sel's first exit step (out, hide or an exit preset), or -1. */
export const exitOf = (builds: Builds, sel: string, known: KnownPresets): number => builds.findIndex(isKind('exit', sel, known));

/** Removes every exit step of sel; its entrance and all other steps stay. */
export function removeExit(builds: Builds, sel: string, known: KnownPresets): unknown[] {
  const isExit = isKind('exit', sel, known);
  return resetFirst(builds.filter((s) => !isExit(s)));
}

// Animation Painter (B5.4): copies one element's build steps to others, beat by beat.

export interface CopyAnimationsResult {
  /** One new builds array per beat that changes, for setBuilds. */
  edits: { beat: string; builds: unknown[] }[];
  /** The source's JS rows, not copied here (B6.12 converts the editable ones). */
  jsRows: JsRow[];
  /** jsRows.length. Build steps that reach the source only through a non-exact sel are neither copied nor counted. */
  skipped: number;
}

/** An id that makes a valid CSS id selector unescaped: an ident start, then ident characters. */
const ELEMENT_ID = /^(?:--|-?(?:[A-Za-z_]|[^\0-\x7F]))(?:[\w-]|[^\0-\x7F])*$/u;

function idSelector(id: string): string {
  if (!ELEMENT_ID.test(id)) throw new RangeError(`not an element id: ${JSON.stringify(id)}`);
  return `#${id}`;
}

/** A copy of step for sel that starts with it: a beat step keeps its t, others go 'with' it at t 0. */
function copyStep(step: unknown, sel: string): Step {
  const copy: Step = { ...structuredClone(asStep(step)), sel };
  return copy.start === undefined || copy.start === 'beat' ? copy : { ...copy, start: 'with', t: 0 };
}

/**
 * In every beat where '#fromId' has build steps, each target's exact '#id' steps are replaced by
 * copies of the source's, in source order, each placed right after its source step so that it starts
 * and ends with it (and the steps after it keep their timing). Steps of other elements that were
 * anchored to a removed target step keep their start field and anchor to the step now before them.
 * Beats the copy would not change are left out. Throws a RangeError for an id that is not an element id.
 */
export function copyAnimations(
  spine: SpineSnapshot, cues: CuesResult, fromId: string, toIds: readonly string[],
): CopyAnimationsResult {
  const from = idSelector(fromId);
  const targets = [...new Set(toIds.map(idSelector))].filter((sel) => sel !== from);
  const painted = (step: unknown): unknown[] => {
    const { sel } = asStep(step);
    if (targets.includes(sel as string)) return [];
    return sel === from ? [step, ...targets.map((t) => copyStep(step, t))] : [step];
  };
  const edits = targets.length === 0 ? [] : spine.refs.flatMap((beat) => {
    const builds = spine.locate(beat)?.beat.builds ?? [];
    if (!builds.some((s) => asStep(s).sel === from)) return [];
    const next = resetFirst(builds.flatMap(painted));
    return jsonEqual(next, builds) ? [] : [{ beat, builds: next }];
  });
  const jsRows = rowsForElement(spine, cues, fromId).flatMap((r) => (r.origin === 'js' ? [r] : []));
  return { edits, jsRows, skipped: jsRows.length };
}
