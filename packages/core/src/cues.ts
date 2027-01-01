// cues.ts: the cue model over the motion call sites of beats/*.js.
//
// CUE_OPTIONS mirrors the authoring methods of packages/engine/src/talk.js: each method's
// positional argument slots and their defaults, the slot of its options object, and that
// object's destructured defaults. test/cues-options.test.ts parses talk.js and keeps the two in step.
// staticCues reads one registration's sites (motionast.ts) into keyed rows with their editable
// fields, literal options and the reason a row is locked.
import { beatParam, callSites, numLit, type MotionSite, type N } from './motionast.ts';
import type { Registration } from './motionsrc.ts';

/** A literal option value; null marks a default that is not a literal (count's format). */
export type CueOptValue = number | string | boolean | null;

export interface CueOptionSpec {
  /** Positional parameter names; the options object's slot is named `opts`. */
  args: readonly string[];
  /** Defaults of positional slots, when any slot has one (tween and draw's ease). */
  argDefaults?: Readonly<Record<string, CueOptValue>>;
  /** Index of the options object, when the method takes one. */
  opts?: number;
  /** The options object's keys, in engine order, with their defaults. */
  defaults: Readonly<Record<string, CueOptValue>>;
}

export const CUE_OPTIONS: Readonly<Record<string, CueOptionSpec>> = {
  anim: { args: ['sel', 't', 'dur', 'keyframes', 'opts'], opts: 4, defaults: { ease: 'out', stagger: 0 } },
  in: {
    args: ['sel', 't', 'opts'], opts: 2,
    defaults: { dur: 1, y: 40, x: 0, scale: 1, blur: 12, stagger: 0, ease: 'out', op: 1 },
  },
  out: {
    args: ['sel', 't', 'opts'], opts: 2,
    defaults: { dur: 0.6, y: -30, x: 0, scale: 1, blur: 10, stagger: 0, ease: 'inOut' },
  },
  show: { args: ['sel', 't', 'opts'], opts: 2, defaults: { op: 1 } },
  hide: { args: ['sel', 't'], defaults: {} },
  tween: { args: ['t', 'dur', 'fn', 'ease'], argDefaults: { ease: 'out' }, defaults: {} },
  count: { args: ['sel', 't', 'dur', 'to', 'opts'], opts: 4, defaults: { from: 0, format: null } },
  type: { args: ['sel', 't', 'dur', 'opts'], opts: 3, defaults: { cursor: false } },
  words: { args: ['sel', 't', 'opts'], opts: 2, defaults: { stagger: 0.09, dur: 0.9, y: 30, blur: 8 } },
  draw: { args: ['sel', 't', 'dur', 'a', 'b', 'ease'], argDefaults: { ease: 'inOut' }, defaults: {} },
};

/** Methods sharing a call shape, so a cue may swap between members of one family. */
export const EFFECT_FAMILIES: readonly (readonly string[])[] = [['in', 'out', 'words'], ['show', 'hide']];

/** Recorded engine calls per authored call: words runs show and then in. */
export const CALLS_PER_INVOCATION: Readonly<Record<string, number>> = { words: 2 };

/** Identifies a cue in its beat: nth counts earlier sites with the same method and sel; text guards staleness. */
export interface CueKey { method: string; sel: string | null; nth: number; text: string }
export type CueLock = 'loop' | 'conditional' | 'helper' | 'absolute' | 'computed' | 'unparsed';
export interface StaticCue {
  key: CueKey;
  /** The call's range in the file. */
  start: number;
  end: number;
  /** Null when every sel, time and option value is literal. */
  lock: CueLock | null;
  /** Rewritable fields: t, dur, a positional ease, method (within its family) and option keys. */
  editable: string[];
  /** Literal values in the options object, in source order. A non-literal value locks the row as
   *  computed, except for keys without a literal default (count's format). */
  opts: Record<string, CueOptValue>;
  t: number | null;
  dur: number | null;
}

const isFnNode = (n: N | null) => !!n && (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression');
/** A string, number or boolean literal value; undefined otherwise. */
export function literal(n: N): CueOptValue | undefined {
  const num = numLit(n);
  if (num) return num.value;
  if (n.type === 'Literal' && (typeof n.value === 'string' || typeof n.value === 'boolean')) return n.value;
  if (n.type === 'TemplateLiteral' && n.expressions.length === 0) return n.quasis[0].value.cooked as string;
  return undefined;
}

interface Parsed { opts: Record<string, CueOptValue>; editable: string[]; computed: boolean; unparsed: boolean }

/** The literal options of an object argument, or null when its shape cannot be read. */
function readOpts(o: N): { opts: Record<string, CueOptValue>; computed: string[] } | null {
  if (o.type !== 'ObjectExpression') return null;
  let opts: Record<string, CueOptValue> = {}, computed: string[] = [];
  for (const p of o.properties as N[]) {
    if (p.type !== 'Property' || p.computed || p.kind !== 'init') return null;
    // A repeated key overrides the earlier one at runtime, so the last occurrence wins.
    const k = p.key.name ?? p.key.value, v = literal(p.value);
    const { [k]: _prev, ...rest } = opts;
    opts = v === undefined ? rest : { ...rest, [k]: v };
    computed = [...computed.filter((c) => c !== k), ...(v === undefined ? [k] : [])];
  }
  return { opts, computed };
}

function parseArgs(method: string, args: N[]): Parsed {
  const spec = CUE_OPTIONS[method]!;
  const res: Parsed = { opts: {}, editable: [], computed: false, unparsed: false };
  if (args.some((a) => a.type === 'SpreadElement')) return { ...res, unparsed: true };
  spec.args.forEach((name, i) => {
    const a = args[i];
    const v = a && literal(a);
    if (name === 'sel') res.computed ||= !!a && typeof v !== 'string';
    const timed = name === 't' || name === 'dur', eased = !!spec.argDefaults && name in spec.argDefaults;
    if (timed || eased) {
      const ok = timed ? typeof v === 'number' : !a || typeof v === 'string';
      if (ok) res.editable.push(name);
      else res.computed ||= !!a;
    }
  });
  if (EFFECT_FAMILIES.some((f) => f.includes(method))) res.editable.push('method');
  if (spec.opts === undefined) return res;
  const o = args[spec.opts] ? readOpts(args[spec.opts]!) : { opts: {}, computed: [] };
  if (!o) return { ...res, unparsed: true };
  for (const [k, d] of Object.entries(spec.defaults)) if (d !== null && (k in o.opts || !hasKey(args[spec.opts], k))) res.editable.push(k);
  return { ...res, opts: o.opts, computed: res.computed || o.computed.some((k) => spec.defaults[k] !== null) };
}
/** Whether an options object names `k` (with any value). */
const hasKey = (o: N | undefined, k: string) => !!o && (o.properties as N[]).some((p) => (p.key?.name ?? p.key?.value) === k);

function siteLock(s: MotionSite): CueLock | null {
  if (s.inLoop) return 'loop';
  if (s.inConditional) return 'conditional';
  if (s.kind === 'helper') return 'helper';
  if (s.kind === 'absolute') return 'absolute';
  return s.method && Object.hasOwn(CUE_OPTIONS, s.method) ? null : 'unparsed';
}

function siteCue(text: string, s: MotionSite): Omit<StaticCue, 'key'> & { method: string; sel: string | null } {
  const call = s.call, args = call.arguments as N[];
  const method = s.kind === 'helper' ? text.slice(call.callee.start, call.callee.end) : s.kind === 'absolute' ? `T.${s.method}` : s.method!;
  const base = { method, start: call.start as number, end: call.end as number };
  const firstSel = args[0] && s.kind !== 'helper' ? literal(args[0]) : undefined;
  const sel = typeof firstSel === 'string' && s.method !== 'tween' ? firstSel : null;
  const early = siteLock(s);
  if (early) return { ...base, sel, lock: early, editable: [], opts: {}, t: null, dur: null };
  const p = parseArgs(s.method!, args);
  if (p.unparsed) return { ...base, sel, lock: 'unparsed', editable: [], opts: {}, t: null, dur: null };
  const at = (name: string) => { const i = CUE_OPTIONS[s.method!]!.args.indexOf(name); return i < 0 ? undefined : numLit(args[i])?.value; };
  const dur = at('dur') ?? (typeof p.opts.dur === 'number' ? p.opts.dur : null);
  return { ...base, sel, lock: p.computed ? 'computed' : null, editable: p.editable, opts: p.opts, t: at('t') ?? null, dur };
}

/** Every motion site of one registration, keyed and classified for editing. */
export function staticCues(fileText: string, registration: Registration): StaticCue[] {
  const fn = registration.fn as N | null;
  const bName = fn && isFnNode(fn) ? beatParam(fn) : null;
  if (!fn || !bName) return [];
  const seen = new Map<string, number>();
  return callSites(fn, bName).map((s) => {
    const { method, sel, ...rest } = siteCue(fileText, s);
    const id = JSON.stringify([method, sel]);
    const nth = seen.get(id) ?? 0;
    seen.set(id, nth + 1);
    return { key: { method, sel, nth, text: fileText.slice(rest.start, rest.end) }, ...rest };
  });
}
