// cues.ts: the cue model over the motion call sites of beats/*.js.
//
// CUE_OPTIONS mirrors the authoring methods of packages/engine/src/talk.js: each method's
// positional argument slots and their defaults, the slot of its options object, and that
// object's destructured defaults. test/cues-options.test.ts parses talk.js and keeps the two in step.
// staticCues reads one registration's sites (motionast.ts) into keyed rows with their editable
// fields, literal options and the reason a row is locked. talkCues joins a recording to those
// sites (and adds one row per build step), the single feed of JS and build motion rows.
import { r6 } from './layout.ts';
import type { LoadedTalk, SourceFile } from './load.ts';
import { beatParam, callSites, numLit, type MotionSite, type N } from './motionast.ts';
import { registrations, type Registration } from './motionsrc.ts';
import type { CallLoc, MotionCall, Recording } from './record.ts';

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

/** The motion sites of a registration's beat function; none without a simple B parameter. */
function beatSites(registration: Registration): MotionSite[] {
  const fn = registration.fn as N | null;
  const bName = fn && isFnNode(fn) ? beatParam(fn) : null;
  return fn && bName ? callSites(fn, bName) : [];
}

/** Every motion site of one registration, keyed and classified for editing. */
export function staticCues(fileText: string, registration: Registration): StaticCue[] {
  const seen = new Map<string, number>();
  return beatSites(registration).map((s) => {
    const { method, sel, ...rest } = siteCue(fileText, s);
    const id = JSON.stringify([method, sel]);
    const nth = seen.get(id) ?? 0;
    seen.set(id, nth + 1);
    return { key: { method, sel, nth, text: fileText.slice(rest.start, rest.end) }, ...rest };
  });
}

/** A motion row of a beat: a JS call site joined to its recorded calls, or one build step. */
export interface TalkCue {
  beat: string;
  origin: 'js' | 'build';
  /** Build rows: the step's index in the beat's builds. */
  build?: number | undefined;
  method: string;
  sel: string | null;
  /** JS rows: the site's key, motion file and character range there. */
  key?: CueKey | undefined;
  file?: string | undefined;
  range?: [number, number] | undefined;
  /** Times the site or step ran (words counts once though it records two calls); 0 when it never ran. */
  count: number;
  /** Recorded calls joined to the row. */
  calls: number;
  /** Beat-relative extent of the joined calls; null when none ran. */
  start: number | null;
  end: number | null;
  /** Element keys (Recording.elements) the joined calls animate, first seen first. */
  targets: string[];
  /** The first joined call's frames (see MotionCall). */
  loc?: CallLoc | undefined;
  beatLoc?: CallLoc | undefined;
  lock: CueLock | null;
  editable: string[];
  opts: Record<string, CueOptValue>;
  t: number | null;
  dur: number | null;
  /** Some joined call animates opacity, or sets it (a B.set of style opacity; a top-level opacity is not read). */
  opacity: boolean;
}
export interface TalkCuesOptions { ref?: string | undefined; target?: string | undefined }

interface SiteGroup { beat: string; file: string; reg: Registration; lines: number[]; cues: StaticCue[]; helper: boolean[] }

/** Line start offsets, splitting on every ECMAScript line terminator as engines number stack frames. */
const lineStarts = (text: string) => [0, ...[...text.matchAll(/\r\n?|[\n\u2028\u2029]/g)].map((m) => m.index + m[0].length)];

/** Every registration of the talk's motion files with its static sites (unparseable files have none). */
function siteGroups(talk: LoadedTalk): SiteGroup[] {
  const files = new Map<string, SourceFile>();
  for (const c of [...talk.chapters, ...(talk.publicChapter ? [talk.publicChapter] : [])]) if (c.motion) files.set(c.motion.path, c.motion);
  return [...files.values()].flatMap((f) => {
    let regs: Registration[];
    try { regs = registrations(f.text); } catch { return []; }
    const lines = lineStarts(f.text);
    return regs.map((reg) => ({
      beat: reg.id, file: f.path, reg, lines, cues: staticCues(f.text, reg), helper: beatSites(reg).map((s) => s.kind === 'helper'),
    }));
  });
}

/** A JS call joined to a site, with the index of its motion frame that fell in the site. */
interface Joined { call: MotionCall; frame: number }

/** The group, site and frame index of a JS call: its first motion frame inside the beat's
 *  registration that falls in a site, matched to the innermost site whose range holds it. */
function siteOf(groups: SiteGroup[], call: MotionCall): [SiteGroup, number, number] | null {
  for (const [fi, f] of (call.motionFrames ?? []).entries()) {
    for (const g of groups) {
      if (g.beat !== call.beat || g.file !== f.file) continue;
      const at = (g.lines[f.line - 1] ?? Infinity) + f.col - 1;
      if (at < g.reg.start || at >= g.reg.end) continue;
      const hits = g.cues.map((c, i) => [c, i] as const).filter(([c]) => c.start <= at && at < c.end);
      const best = hits.sort(([a], [b]) => a.end - a.start - (b.end - b.start))[0];
      if (best) return [g, best[1], fi];
    }
  }
  return null;
}

/** The fields a row takes from its joined calls. */
function joined(rec: Recording, calls: MotionCall[]) {
  const base = rec.beats.get(calls[0]?.beat ?? '')?.start ?? 0;
  const first = calls[0];
  return {
    calls: calls.length,
    start: first ? r6(Math.min(...calls.map((c) => c.start)) - base) : null,
    end: first ? r6(Math.max(...calls.map((c) => c.end)) - base) : null,
    targets: [...new Set(calls.flatMap((c) => c.targets))].map((i) => rec.elements[i]!.key),
    loc: first?.loc, beatLoc: first?.beatLoc,
    opacity: calls.some((c) => !!c.opacity || !!c.keys?.includes('style:opacity')),
  };
}

/** Times a helper site ran. Calls are grouped by the frames outside the site (one group per
 *  caller context, as for a nested function called twice); within a group each run of the helper
 *  repeats its first engine call's inner frames once (as across loop iterations). */
function helperCount(calls: Joined[]): number {
  const key = (fs: (CallLoc | undefined)[]) => JSON.stringify(fs.map((f) => f && [f.file, f.line, f.col]));
  const outer = new Map<string, Joined[]>();
  for (const j of calls) {
    const k = key((j.call.motionFrames ?? []).slice(j.frame + 1));
    outer.set(k, [...(outer.get(k) ?? []), j]);
  }
  const inner = (j: Joined) => key([j.call.loc, ...(j.call.motionFrames ?? []).slice(0, j.frame)]);
  return [...outer.values()].reduce((n, js) => n + js.filter((j) => inner(j) === inner(js[0]!)).length, 0);
}

/** Times a site ran: a helper by its runs, a direct site once per CALLS_PER_INVOCATION calls. */
function siteCount(cue: StaticCue, isHelper: boolean, calls: Joined[]): number {
  if (isHelper) return helperCount(calls);
  return Math.ceil(calls.length / (CALLS_PER_INVOCATION[cue.key.method.replace(/^T\./, '')] ?? 1));
}

function jsRow(g: SiteGroup, ci: number, rec: Recording, calls: Joined[]): TalkCue {
  const cue = g.cues[ci]!;
  const { key, start, end, ...rest } = cue;
  return {
    beat: g.beat, origin: 'js', method: key.method, sel: key.sel, key, file: g.file, range: [start, end],
    count: siteCount(cue, g.helper[ci]!, calls), ...rest, ...joined(rec, calls.map((j) => j.call)),
  };
}

function buildRows(rec: Recording, beat: string): TalkCue[] {
  const steps = new Map<number, MotionCall[]>();
  for (const c of rec.beats.get(beat)?.calls ?? []) if (c.origin === 'build') steps.set(c.build!, [...(steps.get(c.build!) ?? []), c]);
  return [...steps].map(([build, calls]) => ({
    beat, origin: 'build', build, method: calls[0]!.method, sel: calls[0]!.sel ?? null, count: 1,
    lock: null, editable: [], opts: {}, t: null, dur: null, ...joined(rec, calls),
  }));
}

/** The JS and build motion rows of a talk, per beat in recording order; ref keeps one beat and
 *  target the rows that animate that element key. */
export function talkCues(talk: LoadedTalk, rec: Recording, o: TalkCuesOptions = {}): TalkCue[] {
  const groups = siteGroups(talk);
  const joinedCalls = new Map<string, Joined[]>();
  for (const b of rec.beats.values()) {
    for (const c of b.calls) {
      const hit = c.origin ? null : siteOf(groups, c);
      if (!hit) continue;
      const id = `${groups.indexOf(hit[0])}:${hit[1]}`;
      joinedCalls.set(id, [...(joinedCalls.get(id) ?? []), { call: c, frame: hit[2] }]);
    }
  }
  const beats = [...new Set([...rec.beats.keys(), ...groups.map((g) => g.beat)])].filter((b) => o.ref === undefined || b === o.ref);
  const rows = beats.flatMap((beat) => [
    ...groups.flatMap((g, gi) => (g.beat !== beat ? [] : g.cues.map((_, ci) => jsRow(g, ci, rec, joinedCalls.get(`${gi}:${ci}`) ?? [])))),
    ...buildRows(rec, beat),
  ]);
  return o.target === undefined ? rows : rows.filter((r) => r.targets.includes(o.target!));
}
