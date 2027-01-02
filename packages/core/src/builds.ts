// builds.ts: the rules for one declarative build step (PLAN 3.4). The schema accepts any step so a
// typo never nulls the spine; checkBuildStep says what is wrong with it (A3.4 reports these as
// build-step-invalid diagnostics). lowerStep turns a step into LoweredCall[] and resolveAnchors
// places each step in its beat (A3.6). filmSpine inlines the lowered steps into the spine that
// compile and publish embed (A3.7).
import { BUILTIN_PRESETS } from './presets/builtin/index.ts';
import { lowerPresetStep, presetCatalog, type PresetCatalog } from './presets/catalog.ts';
import { RELATIVE_PROPS, type LoweredCall, type LoweredKeyframe } from './presets/expand.ts';
import { MAX_SECONDS } from './presets/schema.ts';

/** Each built-in effect and the effect-specific keys it reads. */
export const BUILD_EFFECTS = {
  in: ['dur', 'x', 'y', 'scale', 'blur', 'ease', 'stagger'],
  out: ['dur', 'x', 'y', 'scale', 'blur', 'ease', 'stagger'],
  show: [],
  hide: [],
} as const satisfies Record<string, readonly string[]>;

export type BuildEffect = keyof typeof BUILD_EFFECTS;

/** Keys any step may carry, whatever its effect or preset. */
export const STEP_KEYS = ['sel', 't', 'effect', 'preset', 'params', 'start', 'dur', 'ease', 'repeat', 'stagger'] as const;

const STARTS = ['beat', 'with', 'after'] as const;
const TIME_KEYS = ['t', 'dur', 'stagger'] as const;
/** Effect options talk.js writes into CSS transform and filter, so each must be a plain number. */
const OPTION_KEYS = ['x', 'y', 'scale', 'blur'] as const;
/** The engine's named eases (talk.js EASE) and the CSS easings WAAPI accepts as they are. */
const EASE_NAMES: readonly string[] = ['out', 'inOut', 'in', 'spring', 'linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end'];
const NUM = String.raw`-?(?:\d+\.?\d*|\.\d+)`;
const EASE_FUNCTIONS = [
  new RegExp(`^cubic-bezier\\(\\s*${NUM}(?:\\s*,\\s*${NUM}){3}\\s*\\)$`),
  /^steps\(\s*\d+\s*(?:,\s*(?:jump-start|jump-end|jump-none|jump-both|start|end)\s*)?\)$/,
];

export interface BuildStepCheck { errors: string[]; warnings: string[] }

const isEffect = (v: unknown): v is BuildEffect => typeof v === 'string' && Object.hasOwn(BUILD_EFFECTS, v);

function sourceErrors(step: Record<string, unknown>): string[] {
  const hasEffect = step.effect !== undefined;
  const hasPreset = step.preset !== undefined;
  if (hasEffect && hasPreset) return ['a step has both effect and preset; use one'];
  if (!hasEffect && !hasPreset) return ['a step needs an effect or a preset'];
  if (hasEffect && !isEffect(step.effect)) return [`unknown effect "${String(step.effect)}" (use ${effectList()})`];
  if (hasPreset && typeof step.preset !== 'string') return ['preset must be a string'];
  return [];
}

function effectList(): string {
  const names = Object.keys(BUILD_EFFECTS);
  return `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isSeconds = (v: unknown): boolean => isFiniteNumber(v) && v >= 0 && v <= MAX_SECONDS;
const isEase = (v: unknown): boolean =>
  typeof v === 'string' && (EASE_NAMES.includes(v) || EASE_FUNCTIONS.some((re) => re.test(v)));
const isRepeatCount = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 1;

function startErrors(step: Record<string, unknown>): string[] {
  const start = step.start;
  if (start !== undefined && !(STARTS as readonly unknown[]).includes(start)) {
    return [`start must be beat, with or after, not ${JSON.stringify(start)}`];
  }
  // with and after steps anchor to the previous step, so only a beat start needs its own t.
  const isBeatStart = start === undefined || start === 'beat';
  return isBeatStart && step.t === undefined ? ['a step that starts at the beat needs t'] : [];
}

function numberErrors(step: Record<string, unknown>): string[] {
  const rangeErrs = TIME_KEYS
    .filter((k) => step[k] !== undefined && !isSeconds(step[k]))
    .map((k) => `${k} must be a number from 0 to ${MAX_SECONDS}`);
  // x, y, scale and blur are effect options; on a preset step they are unknown keys and only warn.
  const optionErrs = isEffect(step.effect)
    ? OPTION_KEYS.filter((k) => step[k] !== undefined && !isFiniteNumber(step[k])).map((k) => `${k} must be a number`)
    : [];
  const repeatErr = step.repeat !== undefined && !isRepeatCount(step.repeat)
    ? ['repeat must be a whole number of 1 or more'] : [];
  return [...rangeErrs, ...optionErrs, ...repeatErr];
}

function easeErrors(step: Record<string, unknown>): string[] {
  if (step.ease === undefined || isEase(step.ease)) return [];
  return [`ease must be out, inOut, in, spring, linear, a CSS easing keyword, cubic-bezier() or steps(), not ${JSON.stringify(step.ease)}`];
}

function valueErrors(step: Record<string, unknown>): string[] {
  return [...startErrors(step), ...numberErrors(step), ...easeErrors(step)];
}

function unknownKeyWarnings(step: Record<string, unknown>): string[] {
  const own: readonly string[] = isEffect(step.effect) ? BUILD_EFFECTS[step.effect] : [];
  const known = new Set<string>([...STEP_KEYS, ...own]);
  return Object.keys(step).filter((k) => !known.has(k)).map((k) => `unknown step key "${k}"`);
}

/** Repeat unrolling lands with B1.4; until then lowering ignores repeat, so say so. */
const repeatWarnings = (step: Record<string, unknown>): string[] =>
  step.repeat !== undefined ? ['repeat is not played yet; the step runs once'] : [];

/**
 * Check one build step: exactly one of effect or preset, a known effect, a string preset, a valid
 * start, t when the step starts at the beat, t, dur and stagger from 0 to MAX_SECONDS, numeric x, y,
 * scale and blur, a known ease, and a repeat of 1 or more.
 */
export function checkBuildStep(step: Record<string, unknown>): BuildStepCheck {
  return {
    errors: [...sourceErrors(step), ...valueErrors(step)],
    warnings: [...unknownKeyWarnings(step), ...repeatWarnings(step)],
  };
}

export type StepStart = (typeof STARTS)[number];

/** A step lowered once in core: the film, the engine and the recorder all play x. */
export interface LoweredStep { sel: string; start: StepStart; t: number; x: LoweredCall[] }

interface EffectShape { dur: number; kf: LoweredKeyframe[]; kind: LoweredCall['kind'] }

/** The default dur and recorded keyframes of each effect, matching talk.js and record.ts. */
const EFFECT_SHAPES: Record<BuildEffect, EffectShape> = {
  in: { dur: 1, kf: [{ opacity: 0 }, { opacity: 1 }], kind: 'entrance' },
  out: { dur: 0.6, kf: [{ opacity: 0 }], kind: 'exit' },
  show: { dur: 0.01, kf: [{ opacity: 0 }, { opacity: 1 }], kind: 'entrance' },
  hide: { dur: 0.01, kf: [{ opacity: 0 }, { opacity: 0 }], kind: 'exit' },
};

/** Step keys the call carries itself, so they stay out of opts. */
const CALL_KEYS: ReadonlySet<string> = new Set(['dur', 'ease', 'stagger']);

function lowerEffect(effect: BuildEffect, step: Record<string, unknown>): LoweredCall {
  const shape = EFFECT_SHAPES[effect];
  const keys: readonly string[] = BUILD_EFFECTS[effect];
  // show and hide read no keys: talk.js and record.ts always run them for 0.01 s with no stagger.
  const read = (k: string): unknown => (keys.includes(k) ? step[k] : undefined);
  const dur = read('dur'), ease = read('ease'), stagger = read('stagger');
  const optKeys = keys.filter((k) => !CALL_KEYS.has(k) && step[k] !== undefined);
  return {
    fn: effect,
    at: 0,
    dur: typeof dur === 'number' ? dur : shape.dur,
    kf: shape.kf,
    ...(typeof ease === 'string' ? { ease } : {}),
    ...(typeof stagger === 'number' ? { stagger } : {}),
    kind: shape.kind,
    rel: RELATIVE_PROPS.filter((p) => shape.kf.some((k) => k[p] !== undefined)),
    ...(optKeys.length ? { opts: Object.fromEntries(optKeys.map((k) => [k, step[k]])) } : {}),
  };
}

/** A preset step's own ease overrides every call's; its stagger overrides anim calls' only. */
function withStepTiming(call: LoweredCall, step: Record<string, unknown>): LoweredCall {
  return {
    ...call,
    ...(typeof step.ease === 'string' ? { ease: step.ease } : {}),
    ...(typeof step.stagger === 'number' && call.fn === 'anim' ? { stagger: step.stagger } : {}),
  };
}

function lowerCalls(step: Record<string, unknown>, sel: string, catalog: PresetCatalog): LoweredCall[] | null {
  if (isEffect(step.effect)) return [lowerEffect(step.effect, step)];
  if (typeof step.preset !== 'string') return null;
  const calls = lowerPresetStep({ ...step, sel, preset: step.preset }, catalog).calls;
  return calls ? calls.map((c) => withStepTiming(c, step)) : null;
}

/** Lowers one step, or null when checkBuildStep has errors, sel is missing or the preset fails. */
export function lowerStep(step: Record<string, unknown>, catalog: PresetCatalog): LoweredStep | null {
  if (typeof step.sel !== 'string' || checkBuildStep(step).errors.length) return null;
  const x = lowerCalls(step, step.sel, catalog);
  if (!x) return null;
  const start = (step.start ?? 'beat') as StepStart;
  return { sel: step.sel, start, t: typeof step.t === 'number' ? step.t : 0, x };
}

/** Where a call ends after its step starts: at + dur + stagger x (n minus 1) for n targets. */
const callEnd = (c: LoweredCall, n: number): number => c.at + c.dur + (c.stagger ?? 0) * Math.max(n - 1, 0);

/**
 * Beat-relative starts, one per step. A beat step starts at t; with and after steps start t after
 * the previous step's start or end. A first with anchors at the beat, a first after at jsEnd.
 * countOf(sel) is how many elements sel matches, which sets how far stagger extends an end; each call
 * counts its own target (the step's sel plus the call's sub), since a sub may match more elements.
 */
export function resolveAnchors(steps: readonly LoweredStep[], jsEnd: number, countOf: (sel: string) => number): number[] {
  type Prev = { start: number; end: number };
  const first: Prev = { start: 0, end: jsEnd };
  return steps.reduce<{ starts: number[]; prev: Prev }>(({ starts, prev }, step) => {
    const anchor = step.start === 'beat' ? 0 : step.start === 'with' ? prev.start : prev.end;
    const start = anchor + step.t;
    const end = start + Math.max(0, ...step.x.map((c) => callEnd(c, countOf(step.sel + (c.sub ?? '')))));
    return { starts: [...starts, start], prev: { start, end } };
  }, { starts: [], prev: first }).starts;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
type Beats = Record<string, unknown>[];

/** Every beat list in a raw spine: each chapter's, then the public block's. */
function beatLists(raw: Record<string, unknown>): Beats[] {
  const chapters = Array.isArray(raw.chapters) ? raw.chapters.filter(isRecord) : [];
  const owners = isRecord(raw.public) ? [...chapters, raw.public] : chapters;
  return owners.flatMap((o) => (Array.isArray(o.beats) ? [o.beats.filter(isRecord)] : []));
}

/** The catalog a talk's steps resolve through: the built-ins plus the raw presets member. */
export function talkCatalog(raw: unknown): PresetCatalog {
  return presetCatalog(isRecord(raw) ? raw.presets : undefined, BUILTIN_PRESETS).catalog;
}

const lowerBeat = (beat: Record<string, unknown>, catalog: PresetCatalog): Record<string, unknown> =>
  Array.isArray(beat.builds)
    ? { ...beat, builds: beat.builds.filter(isRecord).map((s) => lowerStep(s, catalog)).filter((s) => s !== null) }
    : beat;

const lowerBeats = (owner: Record<string, unknown>, catalog: PresetCatalog): Record<string, unknown> =>
  Array.isArray(owner.beats) ? { ...owner, beats: owner.beats.map((b) => (isRecord(b) ? lowerBeat(b, catalog) : b)) } : owner;

/**
 * The spine the film plays: raw itself when no beat has builds and there is no presets member,
 * else a copy with every step lowered to {sel, start, t, x}, unresolvable steps dropped and
 * presets removed, so the engine never needs the catalog.
 */
export function filmSpine(raw: unknown, catalog: PresetCatalog): unknown {
  if (!isRecord(raw)) return raw;
  const hasBuilds = beatLists(raw).some((beats) => beats.some((b) => Object.hasOwn(b, 'builds')));
  if (!hasBuilds && !Object.hasOwn(raw, 'presets')) return raw;
  const { presets: _p, ...rest } = structuredClone(raw);
  const chapters = Array.isArray(rest.chapters) ? rest.chapters.map((c) => (isRecord(c) ? lowerBeats(c, catalog) : c)) : rest.chapters;
  return {
    ...rest,
    ...(Object.hasOwn(rest, 'chapters') ? { chapters } : {}),
    ...(isRecord(rest.public) ? { public: lowerBeats(rest.public, catalog) } : {}),
  };
}
