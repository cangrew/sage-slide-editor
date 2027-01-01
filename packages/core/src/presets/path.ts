// presets/path.ts: samples a motion path (an SVG d subset or a polyline) into translate keyframes
// evenly spaced by arc length. Curves are flattened adaptively; the output is relative to the
// path's first point, so the element starts where it stands.
import { PresetError } from './expr.ts';
import { MAX_KEYFRAMES } from './schema.ts';

export const MAX_SEGMENTS = 64;
const FLATNESS = 0.02;
const MAX_DEPTH = 12;
/** Bounds coordinates so the absolute FLATNESS cannot force every curve to full depth on huge values. */
export const MAX_COORD = 1e5;
/** A return leg shorter than the 2-decimal px rounding is treated as already closed. */
const CLOSED = 0.005;
const ARGS: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, Z: 0 };
const TOKEN = /([MLHVCQZ])|([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)|[\s,]+|(.)/gi;

type Pt = readonly [number, number];
/** A line, quadratic or cubic Bezier as its control points. */
type Bez = readonly Pt[];
export type PathSource = string | readonly (readonly number[])[];
export interface SampleOptions { count?: number; return?: boolean }
export type PathKeyframe = { offset: number; translate: string };
export interface SampledPath { kf: PathKeyframe[] | null; length: number; problem?: string }

function tokenize(d: string): (string | number)[] {
  return [...d.matchAll(TOKEN)].flatMap(([, cmd, num, bad]): (string | number)[] => {
    if (bad !== undefined) throw new PresetError(`unexpected "${bad}"`);
    if (num === undefined) return cmd !== undefined ? [cmd] : [];
    const n = Number(num);
    if (!(Math.abs(n) <= MAX_COORD)) throw new PresetError(`number out of range: ${num}`);
    return [n];
  });
}

function segment(up: string, a: number[], cur: Pt, start: Pt, isRel: boolean): Bez {
  const p = (x: number, y: number): Pt => (isRel ? [cur[0] + x, cur[1] + y] : [x, y]);
  if (up === 'H') return [cur, [isRel ? cur[0] + a[0]! : a[0]!, cur[1]]];
  if (up === 'V') return [cur, [cur[0], isRel ? cur[1] + a[0]! : a[0]!]];
  if (up === 'C') return [cur, p(a[0]!, a[1]!), p(a[2]!, a[3]!), p(a[4]!, a[5]!)];
  if (up === 'Q') return [cur, p(a[0]!, a[1]!), p(a[2]!, a[3]!)];
  return up === 'Z' ? [cur, start] : [cur, p(a[0]!, a[1]!)];
}

/** Parses M/L/H/V/C/Q/Z (absolute or relative, implicit repeats) into one subpath. */
function parseD(d: string): Bez[] {
  const toks = tokenize(d);
  if (typeof toks[0] !== 'string' || toks[0].toUpperCase() !== 'M') throw new PresetError('a path starts with M');
  const segs: Bez[] = [];
  let [cur, start, cmd, i]: [Pt, Pt, string, number] = [[0, 0], [0, 0], '', 0];
  while (i < toks.length) {
    const t = toks[i];
    if (typeof t === 'string') [cmd, i] = [t, i + 1];
    else if (cmd.toUpperCase() === 'Z') throw new PresetError(`unexpected number ${t}`);
    const up = cmd.toUpperCase();
    const args = toks.slice(i, i + ARGS[up]!);
    if (args.length < ARGS[up]! || args.some(a => typeof a !== 'number')) throw new PresetError(`${cmd} needs ${ARGS[up]} numbers`);
    i += args.length;
    if (up === 'M') {
      if (segs.length > 0) throw new PresetError('a motion path has one subpath');
      cur = start = segment('L', args as number[], cur, start, cmd === 'm')[1]!;
      cmd = cmd === 'm' ? 'l' : 'L';
      continue;
    }
    const seg = segment(up, args as number[], cur, start, cmd !== up);
    segs.push(seg);
    if (segs.length > MAX_SEGMENTS) throw new PresetError(`more than ${MAX_SEGMENTS} segments`);
    cur = seg[seg.length - 1]!;
  }
  if (segs.length === 0) throw new PresetError('the path has no segments');
  return segs;
}

const isCoord = (v: unknown): v is number => typeof v === 'number' && Math.abs(v) <= MAX_COORD;

function parsePoints(points: readonly (readonly number[])[]): Bez[] {
  if (points.length < 2) throw new PresetError('a path needs at least 2 points');
  if (points.length > MAX_SEGMENTS + 1) throw new PresetError(`more than ${MAX_SEGMENTS} segments`);
  const pts = points.map((p): Pt => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(isCoord)) {
      throw new PresetError(`points are finite [x, y] pairs within ${MAX_COORD}`);
    }
    return [p[0]!, p[1]!];
  });
  return pts.slice(1).map((p, j) => [pts[j]!, p]);
}

const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Distance from p to the segment ab, so a control point beyond an end still counts. */
function toChord(p: Pt, a: Pt, b: Pt): number {
  const len2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / len2));
  return dist(p, lerp(a, b, t));
}

/** de Casteljau split at t = 0.5. */
function split(bez: Bez): [Bez, Bez] {
  const levels: Bez[] = [bez];
  while (levels[levels.length - 1]!.length > 1) {
    const last = levels[levels.length - 1]!;
    levels.push(last.slice(1).map((p, j) => lerp(last[j]!, p, 0.5)));
  }
  return [levels.map(l => l[0]!), levels.map(l => l[l.length - 1]!).reverse()];
}

/** The points after bez[0] of an adaptive polyline approximation. */
function flatten(bez: Bez, depth = 0): Pt[] {
  const [a, b] = [bez[0]!, bez[bez.length - 1]!];
  if (depth >= MAX_DEPTH || bez.slice(1, -1).every(p => toChord(p, a, b) <= FLATNESS)) return [b];
  const [l, r] = split(bez);
  return [...flatten(l, depth + 1), ...flatten(r, depth + 1)];
}

function pointAt(pts: readonly Pt[], cum: readonly number[], s: number): Pt {
  const idx = cum.findIndex(c => c >= s);
  const j = idx < 0 ? pts.length - 2 : Math.max(0, idx - 1);
  const span = cum[j + 1]! - cum[j]!;
  return span === 0 ? pts[j]! : lerp(pts[j]!, pts[j + 1]!, (s - cum[j]!) / span);
}

const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places + 0;

function sample(segs: readonly Bez[], opts: SampleOptions): SampledPath {
  const pts = [segs[0]![0]!, ...segs.flatMap(s => flatten(s))];
  let total = 0;
  const cum = pts.map((p, j) => (total += j === 0 ? 0 : dist(pts[j - 1]!, p)));
  const length = total;
  if (!(length > 0) || !Number.isFinite(length)) throw new PresetError('the path has no finite length');
  const [first, last] = [pts[0]!, pts[pts.length - 1]!];
  const back = opts.return && dist(last, first) > CLOSED ? dist(last, first) : 0;
  const cap = MAX_KEYFRAMES - (back > 0 ? 1 : 0);
  const count = Number.isFinite(opts.count) ? opts.count! : cap;
  const n = Math.min(cap, Math.max(2, Math.floor(count)));
  const key = (s: number, p: Pt): PathKeyframe => ({
    offset: round(s / (length + back), 4),
    translate: `${round(p[0] - first[0], 2)}px ${round(p[1] - first[1], 2)}px`,
  });
  const at = (i: number) => (i === n - 1 ? length : (length * i) / (n - 1));
  const kf = Array.from({ length: n }, (_, i) => key(at(i), pointAt(pts, cum, at(i))));
  return { kf: back > 0 ? [...kf, key(length + back, first)] : kf, length };
}

/** Samples a d string or a polyline. A malformed or oversized path gives a problem. */
export function samplePath(source: PathSource, opts: SampleOptions = {}): SampledPath {
  try {
    return sample(typeof source === 'string' ? parseD(source) : parsePoints(source), opts);
  } catch (err) {
    if (!(err instanceof PresetError)) throw err;
    return { kf: null, length: 0, problem: err.message };
  }
}
