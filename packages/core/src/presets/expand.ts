// presets/expand.ts: expandPreset turns a parsed sage-preset/1 document plus step overrides
// into LoweredCall[], the shape the runtime, the preview and effect steps (A3.6) all play.
// Param problems fall back to defaults; any evaluation or safe-CSS failure rejects the preset.
import { evaluate, substitute, isCssColour, PresetError, type Scope, type ScopeValue } from './expr.ts';
import { samplePath, type PathKeyframe, type PathSource } from './path.ts';
import { CALL_FNS, cssProblem, isPathParam, MAX_EXPR, MAX_SECONDS, type Preset, type PresetCall, type PresetParam } from './schema.ts';

/** Keyframe properties applied relative to the element's static value (A3.8, A3.9, B7.1). */
export const RELATIVE_PROPS = ['opacity', 'rotate', 'scale'] as const;
export type RelativeProp = (typeof RELATIVE_PROPS)[number];
export type LoweredKeyframe = Readonly<Record<string, number | string>>;

/** Every fn the runtime dispatches. Presets lower to anim, draw and type; A3.6 effect steps add the rest. */
export const LOWERED_FNS = [...CALL_FNS, 'in', 'out', 'show', 'hide', 'set'] as const;
export type LoweredFn = (typeof LOWERED_FNS)[number];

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
  /** Effect options (x, y, scale, blur) an effect step passes to B.in or B.out. */
  opts?: Readonly<Record<string, unknown>>;
}

export interface ExpandOptions { params?: Readonly<Record<string, unknown>>; dur?: number }
export interface ExpandResult { calls: LoweredCall[] | null; problems: string[] }

/** Properties whose substituted strings become numbers, so the runtime can scale them. */
const NUMERIC_PROPS = new Set(['offset', 'opacity', 'draw']);
const NUMBER = /^-?\d+(?:\.\d+)?$/;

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

const hasPath = (preset: Preset): boolean => preset.calls.some(c => c.path);

/** Scope names the expander sets itself; a param of that name is reported and skipped. */
const RESERVED_NAMES: ReadonlySet<string> = new Set(['dur']);

/** The expression scope: every param by name (defaults, clamped, enum records) plus dur. */
function buildScope(preset: Preset, opts: ExpandOptions, problems: string[]): Scope {
  const given = opts.params ?? {};
  const named = new Set([...Object.keys(preset.params), ...Object.keys(given)]);
  [...named].filter(k => RESERVED_NAMES.has(k)).forEach(k => problems.push(`params.${k}: ${k} is reserved`));
  Object.keys(given).filter(k => !RESERVED_NAMES.has(k) && !Object.hasOwn(preset.params, k))
    .filter(k => !(hasPath(preset) && isPathParam(k)))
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

/** Samples params.points or params.d; null (keeping authored keyframes, see returnTrip) when absent or bad. */
function pathKeyframes(params: Readonly<Record<string, unknown>>, problems: string[]): PathKeyframe[] | null {
  const name = params.points !== undefined ? 'points' : params.d !== undefined ? 'd' : null;
  if (params.return !== undefined && typeof params.return !== 'boolean') problems.push('params.return: is not a boolean');
  if (name === null) return null;
  const source = params[name];
  const isSource = name === 'd' ? typeof source === 'string' : Array.isArray(source);
  const r = isSource ? samplePath(source as PathSource, { return: params.return === true })
    : { kf: null, problem: name === 'd' ? 'is not a string' : 'is not an array of points' };
  if (r.problem) problems.push(`params.${name}: ${r.problem}`);
  return r.kf;
}

/** Each keyframe's offset, spacing missing ones evenly between their known neighbours. */
function resolveOffsets(kf: readonly LoweredKeyframe[]): number[] {
  const last = kf.length - 1;
  const known = kf.map((k, j) => typeof k.offset === 'number' ? k.offset : j === 0 ? 0 : j === last ? 1 : undefined);
  return known.map((v, j) => {
    if (v !== undefined) return v;
    const a = known.slice(0, j).findLastIndex(o => o !== undefined);
    const b = j + known.slice(j).findIndex(o => o !== undefined);
    return known[a]! + (known[b]! - known[a]!) * (j - a) / (b - a);
  });
}

/** The authored path in the first half, then straight back to the start, as samplePath does for points. */
function returnTrip(kf: LoweredKeyframe[]): LoweredKeyframe[] {
  const first = kf[0]!;
  if (kf.length < 2 || first.translate === kf[kf.length - 1]!.translate) return kf;
  const offsets = resolveOffsets(kf);
  return [...kf.map((k, j) => ({ ...k, offset: offsets[j]! / 2 })), { ...first, offset: 1 }];
}

function callKeyframes(call: PresetCall, scope: Scope, path: PathKeyframe[] | null, isReturn: boolean, at: (f: string) => string): LoweredKeyframe[] {
  if (call.path && path) return path;
  const kf = call.kf.map((k, j) => fillKeyframe(k, scope, at(`kf.${j}`)));
  checkOffsets(kf, at('kf'));
  return call.path && isReturn ? returnTrip(kf) : kf;
}

function lowerCall(call: PresetCall, i: number, kind: Preset['category'], scope: Scope, path: PathKeyframe[] | null, isReturn: boolean): LoweredCall {
  const at = (field: string) => `calls.${i}.${field}`;
  const kf = callKeyframes(call, scope, path, isReturn, at);
  checkOffsets(kf, at('kf'));
  if (kind === 'entrance') checkEntranceEnd(kf, at('kf'));
  const easeProblem = call.ease === undefined ? null : cssProblem(call.ease);
  if (easeProblem) throw new PresetError(`${at('ease')}: ${easeProblem}`);
  const rel = RELATIVE_PROPS.filter(p => kf.some(k => k[p] !== undefined));
  return {
    fn: call.fn,
    ...(call.sub !== undefined ? { sub: call.sub } : {}),
    at: num(call.at, scope, at('at')),
    dur: num(call.dur, scope, at('dur'), true),
    kf,
    ...(call.ease !== undefined ? { ease: call.ease } : {}),
    ...(call.stagger !== undefined ? { stagger: num(call.stagger, scope, at('stagger')) } : {}),
    kind,
    rel,
  };
}

/** Expands a parsed preset with step overrides. calls is null when any call fails. */
export function expandPreset(preset: Preset, opts: ExpandOptions = {}): ExpandResult {
  const problems: string[] = [];
  const scope = buildScope(preset, opts, problems);
  const path = hasPath(preset) ? pathKeyframes(opts.params ?? {}, problems) : null;
  const isReturn = opts.params?.return === true;
  try {
    return { calls: preset.calls.map((c, i) => lowerCall(c, i, preset.category, scope, path, isReturn)), problems };
  } catch (err) {
    if (!(err instanceof PresetError)) throw err;
    return { calls: null, problems: [...problems, err.message] };
  }
}
