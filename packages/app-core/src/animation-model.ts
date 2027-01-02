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

/** One bar of the pane's timeline, in beat-relative seconds. */
export interface TimelineBar {
  row: AnimationRow;
  start: number;
  end: number;
  /** Recorded in talk.cues, rather than approximated from the step anchors. */
  exact: boolean;
  /** JS rows cannot be retimed from the timeline. */
  locked: boolean;
  lock: CueLock | null;
}

export interface Timeline { beat: string; bars: TimelineBar[]; end: number }

/** The default dur of each build effect, matching core's EFFECT_SHAPES; presets approximate to 1 s. */
const EFFECT_DURS = { in: 1, out: 0.6, show: 0.01, hide: 0.01 } satisfies Record<keyof typeof EFFECT_KEYS, number>;
const DEFAULT_DUR = 1;

type Span = { start: number; end: number };

const recordedSpan = (cue: Cue | null | undefined): Span | null =>
  cue && cue.start != null && cue.end != null ? { start: cue.start, end: cue.end } : null;

/** Whether the step's effect reads key (show and hide read none); a preset step reads only dur. */
function reads(fields: Record<string, unknown>, key: string): boolean {
  const { effect } = fields;
  if (typeof effect !== 'string' || !Object.hasOwn(EFFECT_KEYS, effect)) return key === 'dur';
  return (EFFECT_KEYS[effect as keyof typeof EFFECT_KEYS] as readonly string[]).includes(key);
}

/** The step's dur (else the effect default) plus stagger x (n minus 1) when the cue gives n targets. */
function approxDur(fields: Record<string, unknown>, targets: number): number {
  const { effect, dur, stagger } = fields;
  const fallback = typeof effect === 'string' && Object.hasOwn(EFFECT_DURS, effect) ? EFFECT_DURS[effect as keyof typeof EFFECT_DURS] : DEFAULT_DUR;
  // Preset expansion replaces a dur of 0 with the preset's own dur, which is not known here.
  const isDur = typeof dur === 'number' && (dur > 0 || effect !== undefined);
  const base = reads(fields, 'dur') && isDur ? dur : fallback;
  const spread = reads(fields, 'stagger') && typeof stagger === 'number' ? stagger * Math.max(targets - 1, 0) : 0;
  return base + spread;
}

/** Resolves a step's beat, with or after anchor against the previous step's span. */
function approxSpan(row: BuildRow, prev: Span): Span {
  const fields = isRecord(row.step) ? row.step : {};
  const t = typeof fields.t === 'number' ? fields.t : 0;
  const anchor = fields.start === 'with' ? prev.start : fields.start === 'after' ? prev.end : 0;
  const start = anchor + t;
  return { start, end: start + approxDur(fields, row.cue?.targets.length ?? 1) };
}

function jsBar(row: JsRow): TimelineBar | null {
  const span = recordedSpan(row.cue);
  return span && { row, ...span, exact: true, locked: true, lock: row.lock };
}

/**
 * Core's recorder notes the end of a set or tween always, of any other call only when it matched elements.
 * Known approximation: a row groups every call of one source site and its end is the latest call end, so a
 * loop iteration that matched nothing can still push jsEnd past core's (the cue carries only the aggregate).
 */
const movesJsEnd = ({ row }: TimelineBar): boolean =>
  row.origin === 'js' && (row.cue.targets.length > 0 || /(^|\.)(set|tween)$/.test(row.method));

const maxEnd = (bars: readonly TimelineBar[]): number => bars.reduce((m, b) => Math.max(m, b.end), 0);

const STARTS: readonly unknown[] = [undefined, 'beat', 'with', 'after'];
const EASE_NAMES: readonly string[] = ['out', 'inOut', 'in', 'spring', 'linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end'];
const NUM = String.raw`-?(?:\d+\.?\d*|\.\d+)`;
const EASE_FUNCTIONS = [
  new RegExp(`^cubic-bezier\\(\\s*${NUM}(?:\\s*,\\s*${NUM}){3}\\s*\\)$`),
  /^steps\(\s*\d+\s*(?:,\s*(?:jump-start|jump-end|jump-none|jump-both|start|end)\s*)?\)$/,
];
/** Mirrors core's MAX_SECONDS (presets/schema.ts). */
const MAX_SECONDS = 60;
const isSeconds = (v: unknown): boolean => v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_SECONDS);
const isEase = (v: unknown): boolean => v === undefined || (typeof v === 'string' && (EASE_NAMES.includes(v) || EASE_FUNCTIONS.some((re) => re.test(v))));
const isRepeat = (v: unknown): boolean => v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= 1);
const isOption = (v: unknown): boolean => v === undefined || (typeof v === 'number' && Number.isFinite(v));

/** Mirrors core's checkBuildStep value rules: a step with an error is one lowerStep rejects. */
function passesStepCheck(step: Record<string, unknown>): boolean {
  const isBeatStart = step.start === undefined || step.start === 'beat';
  const options = step.effect !== undefined ? [step.x, step.y, step.scale, step.blur] : [];
  return STARTS.includes(step.start) && !(isBeatStart && step.t === undefined)
    && !(step.effect !== undefined && step.preset !== undefined)
    && [step.t, step.dur, step.stagger].every(isSeconds) && options.every(isOption)
    && isEase(step.ease) && isRepeat(step.repeat);
}

/** Core's recorder drops a step lowerStep rejects, so it neither plays nor anchors the next step. */
const isPlayable = (row: BuildRow): boolean =>
  !row.invalid && !row.unknownPreset && row.sel !== null && isRecord(row.step) && passesStepCheck(row.step)
  && (row.preset === undefined || row.step.params === undefined || isRecord(row.step.params));

/**
 * Build bars in builds-array order, each anchored to the bar before it (the first after at jsEnd).
 * A step with a recorded span did run, so it keeps its bar even when the app-side mirror of core's checks disagrees.
 * A recorded step that matched nothing has end equal to start, but core still anchors the next step at start plus its dur.
 */
function buildBars(rows: readonly BuildRow[], cues: readonly Cue[] | undefined, jsEnd: number): TimelineBar[] {
  const byIndex = new Map((cues ?? []).filter((c) => c.origin === 'build').map((c) => [`${c.beat}#${c.build}`, c] as const));
  const ordered = rows.map((row) => ({ row, cue: byIndex.get(`${row.beat}#${row.index}`) }))
    .filter(({ row, cue }) => recordedSpan(cue) !== null || isPlayable(row)).sort((a, b) => a.row.index - b.row.index);
  const bars: TimelineBar[] = [];
  let prev: Span = { start: 0, end: jsEnd };
  for (const { row, cue } of ordered) {
    const recorded = recordedSpan(cue);
    const span = recorded ?? approxSpan(row, prev);
    bars.push({ row, ...span, exact: recorded !== null, locked: false, lock: null });
    const unmatched = recorded !== null && cue?.targets.length === 0;
    prev = unmatched ? { start: span.start, end: span.start + approxDur(isRecord(row.step) ? row.step : {}, 0) } : span;
  }
  return bars;
}

/**
 * The bars of one beat: exact from talk.cues when cues are given (build cues and JS rows), else
 * approximated from the step anchors with each effect's dur. JS rows are always locked, and one that
 * did not run has no bar, nor does an unrecorded build step core would drop (any checkBuildStep error, unknown preset,
 * no sel or preset params that are not an object). A selector that is not valid CSS is not checked here, so such a step still gets a bar,
 * and a preset step without a dur (or with dur 0) approximates to 1 s. Bars are in start order; end is the latest bar end.
 */
export function timelineFor(beat: string, rows: readonly AnimationRow[], cues?: CuesResult): Timeline {
  const own = rows.filter((r) => r.beat === beat);
  const js = own.flatMap((r) => (r.origin === 'js' ? [jsBar(r)] : [])).filter((b): b is TimelineBar => b !== null);
  const jsEnd = maxEnd(js.filter(movesJsEnd));
  const builds = buildBars(own.filter((r): r is BuildRow => r.origin === 'build'), cues?.cues, jsEnd);
  const bars = [...js, ...builds].sort((a, b) => a.start - b.start);
  return { beat, bars, end: maxEnd(bars) };
}
