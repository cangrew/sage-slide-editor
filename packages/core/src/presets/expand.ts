// presets/expand.ts: expandPreset turns a parsed sage-preset/1 document plus step overrides
// into LoweredCall[], the shape the runtime, the preview and effect steps (A3.6) all play.
// Param problems fall back to defaults; any evaluation or safe-CSS failure rejects the preset.
import { evaluate, substitute, isCssColour, PresetError, type Scope, type ScopeValue } from './expr.ts';
import { cssProblem, MAX_EXPR, MAX_SECONDS, type Preset, type PresetCall, type PresetParam } from './schema.ts';

/** Keyframe properties applied relative to the element's static value (A3.8, A3.9, B7.1). */
export const RELATIVE_PROPS = ['opacity', 'rotate', 'scale'] as const;
export type RelativeProp = (typeof RELATIVE_PROPS)[number];
export type LoweredKeyframe = Readonly<Record<string, number | string>>;

/** Every fn the runtime dispatches. Presets lower to anim, draw and type; A3.6 effect steps add the rest. */
export type LoweredFn = PresetCall['fn'] | 'in' | 'out' | 'show' | 'hide' | 'set';

export interface LoweredCall {
  fn: LoweredFn;
  sub?: string;
  at: number;
  dur: number;
  kf: LoweredKeyframe[];
  ease?: string;
  stagger?: number;
  kind: Preset['category'];
  /** opacity is scaled by the inline opacity, rotate adds to it, scale multiplies it. */
  rel: RelativeProp[];
}

export interface ExpandOptions { params?: Readonly<Record<string, unknown>>; dur?: number; repeat?: number }
export interface ExpandResult { calls: LoweredCall[] | null; problems: string[] }

/** Properties whose substituted strings become numbers, so the runtime can scale them. */
const NUMERIC_PROPS = new Set(['offset', 'opacity', 'draw']);
const NUMBER = /^-?\d+(?:\.\d+)?$/;
export const MAX_REPEAT = 10;

/** The EASE names the runtime maps (packages/engine/src/talk.js), plus linear. */
export const EASE_NAMES = ['out', 'inOut', 'in', 'spring', 'linear'] as const;
const NUM = String.raw`-?(?:\d+(?:\.\d+)?|\.\d+)`;
const BEZIER = new RegExp(String.raw`^cubic-bezier\(\s*(${NUM}(?:\s*,\s*${NUM}){3})\s*\)$`);
const STEPS = /^steps\(\s*(\d+)\s*(?:,\s*(jump-start|jump-end|jump-none|jump-both|start|end)\s*)?\)$/;
const LINEAR = /^linear\((.*)\)$/;
/** One linear() entry: an output value, then up to two percentage stops. */
const LINEAR_ENTRY = new RegExp(String.raw`^${NUM}(?:\s+${NUM}%){0,2}$`);

/** cubic-bezier x1 and x2 must lie in [0, 1], or Element.animate throws. */
function isBezier(ease: string): boolean {
  const m = BEZIER.exec(ease);
  if (!m) return false;
  const [x1, , x2] = m[1]!.split(',').map(Number);
  return [x1!, x2!].every(x => x >= 0 && x <= 1);
}

/** steps() needs at least one step, or two when the position is jump-none. */
function isSteps(ease: string): boolean {
  const m = STEPS.exec(ease);
  return m !== null && Number(m[1]) >= (m[2] === 'jump-none' ? 2 : 1);
}

/** linear() needs at least two entries, each a value optionally followed by stops. */
function isLinearFunction(ease: string): boolean {
  const m = LINEAR.exec(ease);
  if (!m) return false;
  const entries = m[1]!.split(',').map(e => e.trim());
  return entries.length >= 2 && entries.every(e => LINEAR_ENTRY.test(e));
}

/** True for an EASE name, or a cubic-bezier(), steps() or linear() that WAAPI accepts. */
export function isEase(ease: string): boolean {
  if ((EASE_NAMES as readonly string[]).includes(ease)) return true;
  const e = ease.trim();
  return isBezier(e) || isSteps(e) || isLinearFunction(e);
}

type Resolved = { value: ScopeValue; problem?: string };

function resolveNumber(p: Extract<PresetParam, { type: 'number' }>, v: unknown): Resolved {
  if (typeof v !== 'number' || !Number.isFinite(v)) return { value: p.default, problem: 'is not a number' };
  const clamped = Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, v));
  return clamped === v ? { value: v } : { value: clamped, problem: `${v} is clamped to ${clamped}` };
}

function resolveParam(p: PresetParam, v: unknown): Resolved {
  if (p.type === 'number') return resolveNumber(p, v);
  if (p.type === 'color') {
    const isColour = typeof v === 'string' && v.length <= MAX_EXPR && isCssColour(v);
    return isColour ? { value: v } : { value: p.default, problem: `is not a CSS colour of at most ${MAX_EXPR} characters` };
  }
  const key = typeof v === 'string' && Object.hasOwn(p.values, v) ? v : null;
  const chosen = key ?? p.default;
  const problem = key === null ? `"${String(v)}" is not among ${Object.keys(p.values).join(', ')}` : undefined;
  return { value: p.values[chosen]!, ...(problem ? { problem } : {}) };
}

function resolveDur(preset: Preset, dur: number | undefined, problems: string[]): number {
  if (dur === undefined) return preset.dur;
  if (Number.isFinite(dur) && dur > 0 && dur <= MAX_SECONDS) return dur;
  problems.push(`dur: ${dur} is not between 0 and ${MAX_SECONDS} s`);
  return preset.dur;
}

/** Scope names the expander sets itself; a param of that name is reported and skipped. */
const RESERVED_NAMES: ReadonlySet<string> = new Set(['dur']);

function resolveRepeat(preset: Preset, repeat: number | undefined, problems: string[]): number {
  if (repeat === undefined || repeat === 1) return 1;
  if (preset.category !== 'emphasis') {
    problems.push('repeat: only emphasis presets repeat');
    return 1;
  }
  if (Number.isInteger(repeat) && repeat >= 1 && repeat <= MAX_REPEAT) return repeat;
  problems.push(`repeat: ${repeat} is not a whole number from 1 to ${MAX_REPEAT}`);
  return 1;
}

/** Each keyframe's offset: explicit ones kept, the first and last default to 0 and 1, gaps spaced evenly. */
function offsetsOf(kf: readonly LoweredKeyframe[], path: string): number[] {
  const given = kf.map((k, j) => {
    const o = k.offset ?? (j === 0 ? 0 : j === kf.length - 1 ? 1 : undefined);
    if (o !== undefined && typeof o !== 'number') throw new PresetError(`${path}.${j}.offset: "${o}" is not a number`);
    return o;
  });
  return given.map((o, j) => {
    if (o !== undefined) return o;
    const prev = given.slice(0, j).findLastIndex(v => v !== undefined);
    const next = j + given.slice(j).findIndex(v => v !== undefined);
    return given[prev]! + ((given[next]! - given[prev]!) * (j - prev)) / (next - prev);
  });
}

/** Why a call cannot repeat, or null. WAAPI fills a missing 0 or 1 offset from the underlying
 * value only at the ends of the whole animation, so the cycles in between would differ. */
function repeatBlocker(kf: readonly LoweredKeyframe[]): string | null {
  if (kf.length < 2) return 'a call needs at least 2 keyframes to repeat';
  const first = kf[0]!.offset;
  const last = kf[kf.length - 1]!.offset;
  const isOpen = (typeof first === 'number' && first > 0) || (typeof last === 'number' && last < 1);
  return isOpen ? 'a repeated call needs its first offset at 0 and its last at 1' : null;
}

/** A call that cannot repeat plays once with a problem. */
function callRepeat(kf: readonly LoweredKeyframe[], repeat: number, path: string, notes: string[]): number {
  if (repeat === 1) return 1;
  const blocker = repeatBlocker(kf);
  if (blocker === null) return repeat;
  notes.push(`${path}: ${blocker}, so it plays once`);
  return 1;
}

/** Plays the keyframes n times inside the same dur by rescaling every offset into its cycle. */
function unroll(kf: LoweredKeyframe[], n: number, path: string): LoweredKeyframe[] {
  if (n === 1) return kf;
  const offsets = offsetsOf(kf, path);
  return Array.from({ length: n }, (_, r) => kf.map((k, j) => ({ ...k, offset: (r + offsets[j]!) / n }))).flat();
}

/** The call's ease once validated; type calls drop it with a note. */
function lowerEase(call: PresetCall, path: string, notes: string[]): { ease?: string } {
  if (call.ease === undefined) return {};
  if (call.fn === 'type') {
    notes.push(`${path}: type calls ignore ease, so it is dropped`);
    return {};
  }
  if (!isEase(call.ease))
    throw new PresetError(`${path}: "${call.ease}" is not an ease name, cubic-bezier(), steps() or linear`);
  return { ease: call.ease };
}

/** The expression scope: every param by name (defaults, clamped, enum records) plus dur. */
function buildScope(preset: Preset, opts: ExpandOptions, problems: string[]): Scope {
  const given = opts.params ?? {};
  const named = new Set([...Object.keys(preset.params), ...Object.keys(given)]);
  [...named].filter(k => RESERVED_NAMES.has(k)).forEach(k => problems.push(`params.${k}: ${k} is reserved`));
  Object.keys(given).filter(k => !RESERVED_NAMES.has(k) && !Object.hasOwn(preset.params, k))
    .forEach(k => problems.push(`params.${k}: unknown param`));
  const declared = Object.entries(preset.params).filter(([name]) => !RESERVED_NAMES.has(name));
  const entries = declared.map(([name, def]): [string, ScopeValue] => {
    if (!Object.hasOwn(given, name)) return [name, resolveParam(def, def.default).value];
    const r = resolveParam(def, given[name]);
    if (r.problem) problems.push(`params.${name}: ${r.problem}`);
    return [name, r.value];
  });
  return Object.freeze({ ...Object.fromEntries(entries), dur: resolveDur(preset, opts.dur, problems) });
}

/** Runs one field's work, prefixing any PresetError with the field's path. */
function guard<T>(path: string, work: () => T): T {
  try {
    return work();
  } catch (err) {
    throw err instanceof PresetError ? new PresetError(`${path}: ${err.message}`) : err;
  }
}

/** Evaluates a time field and holds literal and evaluated values to 0..MAX_SECONDS (dur above 0). */
function num(v: number | string, scope: Scope, path: string, isPositive = false): number {
  const out = typeof v === 'number' ? v : guard(path, () => evaluate(v, scope));
  const isInRange = Number.isFinite(out) && (isPositive ? out > 0 : out >= 0) && out <= MAX_SECONDS;
  if (!isInRange) throw new PresetError(`${path}: ${out} is not between 0 and ${MAX_SECONDS} s`);
  return out;
}

function fillKeyframe(kf: Readonly<Record<string, number | string | undefined>>, scope: Scope, path: string): LoweredKeyframe {
  const entries = Object.entries(kf).flatMap(([prop, v]): [string, number | string][] => {
    if (v === undefined) return [];
    if (typeof v === 'number') return [[prop, v]];
    const out = guard(`${path}.${prop}`, () => {
      const filled = substitute(v, scope);
      const problem = cssProblem(filled);
      if (problem) throw new PresetError(problem);
      return filled;
    });
    return [[prop, NUMERIC_PROPS.has(prop) && NUMBER.test(out) ? Number(out) : out]];
  });
  return Object.fromEntries(entries);
}

/** WAAPI throws on an offset outside 0..1 or out of order, so report it here instead. */
function checkOffsets(kf: readonly LoweredKeyframe[], path: string): void {
  kf.reduce((prev, k, j) => {
    const v = k.offset;
    if (v === undefined) return prev;
    if (typeof v !== 'number' || v < 0 || v > 1) throw new PresetError(`${path}.${j}.offset: ${v} is not between 0 and 1`);
    if (v < prev) throw new PresetError(`${path}.${j}.offset: ${v} is below the previous offset ${prev}`);
    return v;
  }, 0);
}

/** An entrance that touches opacity must set it to 1 in its final keyframe; WAAPI fills a missing end from the hidden base. */
function checkEntranceEnd(kf: readonly LoweredKeyframe[], path: string): void {
  if (!kf.some(k => k.opacity !== undefined)) return;
  if (kf[kf.length - 1]!.opacity !== 1) throw new PresetError(`${path}: an entrance ends at opacity 1`);
}

interface LowerContext { kind: Preset['category']; scope: Scope; repeat: number; notes: string[] }

function lowerCall(call: PresetCall, i: number, { kind, scope, repeat, notes }: LowerContext): LoweredCall {
  const at = (field: string) => `calls.${i}.${field}`;
  const filled = call.kf.map((k, j) => fillKeyframe(k, scope, at(`kf.${j}`)));
  checkOffsets(filled, at('kf'));
  if (kind === 'entrance') checkEntranceEnd(filled, at('kf'));
  const kf = unroll(filled, callRepeat(filled, repeat, at('kf'), notes), at('kf'));
  const ease = lowerEase(call, at('ease'), notes);
  const rel = RELATIVE_PROPS.filter(p => kf.some(k => k[p] !== undefined));
  return {
    fn: call.fn,
    ...(call.sub !== undefined ? { sub: call.sub } : {}),
    at: num(call.at, scope, at('at')),
    dur: num(call.dur, scope, at('dur'), true),
    kf,
    ...ease,
    ...(call.stagger !== undefined ? { stagger: num(call.stagger, scope, at('stagger')) } : {}),
    kind,
    rel,
  };
}

/** Expands a parsed preset with step overrides. calls is null when any call fails. */
export function expandPreset(preset: Preset, opts: ExpandOptions = {}): ExpandResult {
  const problems: string[] = [];
  const scope = buildScope(preset, opts, problems);
  const ctx: LowerContext = { kind: preset.category, scope, repeat: resolveRepeat(preset, opts.repeat, problems), notes: problems };
  try {
    return { calls: preset.calls.map((c, i) => lowerCall(c, i, ctx)), problems };
  } catch (err) {
    if (!(err instanceof PresetError)) throw err;
    return { calls: null, problems: [...problems, err.message] };
  }
}
