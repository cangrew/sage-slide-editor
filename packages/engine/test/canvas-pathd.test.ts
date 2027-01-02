// canvas.js path data model (C2.11): SageCanvas.pathd parses d and points keeping each token's
// text, and its edits rewrite only the numbers they change. It is pure, so it runs in Node.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { SRC } from './canvas-harness.ts';

const REPO = path.resolve(SRC, '../../..');
const win: any = {};
vm.runInNewContext(fs.readFileSync(path.join(SRC, 'canvas.js'), 'utf8'), { window: win });
const P = win.SageCanvas.pathd;

/** Every d and points value ([kind, value]) in the files under dir. */
function values(dir: string): string[][] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) return values(f);
    if (!/\.(html|svg)$/.test(e.name)) return [];
    return [...fs.readFileSync(f, 'utf8').matchAll(/\s(d|points)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]);
  });
}
/** The token texts that differ between two values of the same shape. */
const changed = (a: string, b: string, kind?: string) => {
  const ta = P.parse(a, kind).tokens.map((t: any) => t.text), tb = P.parse(b, kind).tokens.map((t: any) => t.text);
  expect(tb.length).toBe(ta.length);
  return ta.map((t: string, i: number) => (t === tb[i] ? null : [t, tb[i]])).filter(Boolean);
};

describe('SageCanvas.pathd', () => {
  it('parse then serialize is the identity on every d and points value in issta26', () => {
    const all = values(path.join(REPO, 'fixtures/issta26'));
    expect(all.length).toBeGreaterThan(10);
    for (const [k, v] of all) expect(P.serialize(P.parse(v, k))).toBe(v);
    for (const v of ['10,20 30,40', ' 1 2,3 4 ', '0,0 5,5 10,0']) expect(P.serialize(P.parse(v, 'points'))).toBe(v);
    for (const v of ['M1-2.5.5 1l3e2 4', 'm0 0a5 5 0 0110 10z', 'M0,0 C1,2 3,4 5,6 S7,8 9,10 Q1 1 2 2 T 3 3 z m1 1'])
      expect(P.serialize(P.parse(v))).toBe(v);
    expect(() => P.parse('M 0 0 X 1')).toThrow();
    // separators follow the SVG grammar: wsp only, one comma, and only between two numbers
    for (const v of ['M1,,2 L3 4', 'M1 2 L,3 4', 'M1 2,', ',M1 2', 'M1\u00a02', '1,2,']) expect(() => P.parse(v)).toThrow();
  });
  it('gives vertices with their in and out control points in user units', () => {
    const n = P.nodes('M 50 45 C 60 30 80 30 95 45 c 5 5 10 5 15 0');
    expect(n.map((v: any) => [v.x, v.y])).toEqual([[50, 45], [95, 45], [110, 45]]);
    expect(n[0]).toMatchObject({ in: null, out: { x: 60, y: 30 } });
    expect(n[1]).toMatchObject({ in: { x: 80, y: 30 }, out: { x: 100, y: 50 } });
    expect(n[2]).toMatchObject({ in: { x: 105, y: 50 }, out: null });
    expect(P.nodes('M0 0h33v33H0z').map((v: any) => [v.x, v.y])).toEqual([[0, 0], [33, 0], [33, 33], [0, 33]]);
  });
  it('moves an absolute vertex by rewriting only its two numbers', () => {
    const d = 'M 113 80 L 121 88 L 136 72', out = P.setNode(d, 1, 125, 90);
    expect(out).toBe('M 113 80 L 125 90 L 136 72');
    expect(changed(d, out)).toEqual([['121', '125'], ['88', '90']]);
  });
  it('moves a relative vertex and recomputes the next relative segment so the rest stays put', () => {
    const d = 'm10 10l5 5l5 -5', out = P.setNode(d, 1, 16, 17);
    expect(out).toBe('m10 10l6 7l4 -7');
    expect(P.nodes(out).map((v: any) => [v.x, v.y])).toEqual([[10, 10], [16, 17], [20, 10]]);
    // the style stays: a number with no leading zero keeps none, and adjacent numbers stay apart
    expect(P.setNode('M0 0L.5.5', 1, 0.25, 0.75)).toBe('M0 0L.25.75');
    expect(P.setNode('M1-2', 0, 3, -4)).toBe('M3-4');
    expect(P.setNode('M.5.5L1 1', 0, 1, 1)).toBe('M1 1L1 1');
    expect(P.setNode('M1.5.5', 0, 3, 0.25)).toBe('M3 .25');
  });
  it('rejects a bad vertex index and a result that is not finite', () => {
    for (const n of ['__proto__', '1', 1.5, -1]) expect(() => P.setNode('M0 0 L1 1', n, 5, 5)).toThrow();
    expect(() => P.setNode('M1e308 0 l1e308 0', 0, 0, 0)).toThrow();
  });
  it('turns an H or V whose vertex moves off its axis into an L', () => {
    const d = 'M0 0h33v33H0z';
    expect(P.setNode(d, 1, 30, 0)).toBe('M0 0h30l3 33H0z');
    expect(P.setNode(d, 1, 33, 5)).toBe('M0 0l33 5v28H0z');
    expect(P.setNode('M 0 0 H 10 20', 2, 20, 4)).toBe('M 0 0 H 10 L20 4');
    expect(P.setNode('M 0 0 V 10', 1, 0, 12)).toBe('M 0 0 V 12');
    const chain = 'M0 0 V10 20 H5 15 V30 40', out = P.setNode(chain, 3, 6, 21), was = P.nodes(chain);
    expect(out).toBe('M0 0 V10 20 L6 21 15 20 V30 40');
    expect(P.nodes(out).map((v: any, i: number) => (i === 3 ? null : [v.x, v.y])))
      .toEqual(was.map((v: any, i: number) => (i === 3 ? null : [v.x, v.y])));
  });
  it('keeps implicit H and V repeats readable when they turn into an L run', () => {
    const cases: [string, number, number, number, string, number[][]][] = [
      ['M0 0 H10 20 30', 2, 20, 5, 'M0 0 H10 L20 5 30 0', [[0, 0], [10, 0], [20, 5], [30, 0]]],
      ['M0 0 H10 20 30', 1, 10, 5, 'M0 0 L10 5 20 0 H 30', [[0, 0], [10, 5], [20, 0], [30, 0]]],
      ['M0 0H10-5', 1, 10, 5, 'M0 0L10 5-5 0', [[0, 0], [10, 5], [-5, 0]]],
      ['M0,0 H10,20', 1, 10, 5, 'M0,0 L10 5,20 0', [[0, 0], [10, 5], [20, 0]]],
      ['M0 0H.5.7', 1, 0.5, 3, 'M0 0L.5 3 .7 0', [[0, 0], [0.5, 3], [0.7, 0]]],
      ['M0 0 v10 20', 1, 5, 10, 'M0 0 l5 10 -5 20', [[0, 0], [5, 10], [0, 30]]],
      ['M0 0 h10 20 30', 2, 20, 5, 'M0 0 h10 l10 5 40 -5', [[0, 0], [10, 0], [20, 5], [60, 0]]],
    ];
    for (const [d, n, x, y, out, pts] of cases) {
      expect(P.setNode(d, n, x, y)).toBe(out);
      expect(P.nodes(out).map((v: any) => [v.x, v.y])).toEqual(pts);
    }
  });
  it('keeps an arc\'s radii and flags when its endpoint moves', () => {
    const d = 'M 3400 620 A 40 40 0 1 1 3440 660 L 3440 700', out = P.setNode(d, 1, 3450, 665);
    expect(out).toBe('M 3400 620 A 40 40 0 1 1 3450 665 L 3440 700');
    expect(changed(d, out)).toEqual([['3440', '3450'], ['660', '665']]);
    const rel = P.setNode('m0 0a5 5 0 0110 10 l1 1', 1, 12, 10);
    expect(rel).toBe('m0 0a5 5 0 0112 10 l-1 1');
    expect(P.nodes(rel).map((v: any) => [v.x, v.y])).toEqual([[0, 0], [12, 10], [11, 11]]);
  });
  it('drags a control handle, and a vertex carries its handles with it', () => {
    const d = 'M 50 45 C 60 30 80 30 95 45';
    expect(P.setControl(d, 1, 'in', 85, 25)).toBe('M 50 45 C 60 30 85 25 95 45');
    expect(P.setControl(d, 0, 'out', 55, 20)).toBe('M 50 45 C 55 20 80 30 95 45');
    expect(P.setNode(d, 1, 100, 50)).toBe('M 50 45 C 60 30 85 35 100 50');
    expect(() => P.setControl(d, 0, 'in', 1, 1)).toThrow();
  });
  it('uses the same model for polyline and polygon points', () => {
    const pts = '10,20 30,40 50,60', out = P.setNode(pts, 1, 35, 40, 'points');
    expect(P.nodes(pts, 'points').map((v: any) => [v.x, v.y])).toEqual([[10, 20], [30, 40], [50, 60]]);
    expect(out).toBe('10,20 35,40 50,60');
    expect(changed(pts, out, 'points')).toEqual([['30', '35']]);
  });
  it('removes a vertex and keeps the absolute points of the relative segments after it (C2.14)', () => {
    expect(P.remove('M0 0 L10 0 L10 10 m5 5 l1 1', 'd', 2)).toBe('M0 0 L10 0 m5 15 l1 1');
    expect(P.remove('M0 0 L5 0 M10 0 m 5 5 l 1 1', 'd', 2)).toBe('M0 0 L5 0 m 10 5 l 1 1');
    expect(P.remove('M0 0 m5 5 l1 1', 'd', 0)).toBe('m5 5 l1 1');
    expect(P.remove('M0 0 L5 0 L5 5 z l 1 1', 'd', 0)).toBe('M 5 0 L5 5 z l -4 1');
    expect(P.remove('M0 0 L5 0 L5 5 z m 5 5 l 1 1', 'd', 0)).toBe('M 5 0 L5 5 z m 0 5 l 1 1');
  });
  it('splits the closing edge of a Z and of a polygon (C2.14)', () => {
    expect(P.split('M0 0 L10 0 L10 10 z', 'd', 3, 0.5)).toBe('M0 0 L10 0 L10 10 l -5 -5 z');
    expect(P.split('60,25 70,35 80,25', 'points', 3, 0.5, 2, true)).toBe('60,25 70,35 80,25 70,25');
    expect(P.sampler('60,25 70,35 80,25', 'points').count).toBe(3);
  });
  it('refuses an edit that moves the reflected control of a following S or T (C2.14)', () => {
    expect(() => P.split('M0 0 C0 10 10 10 10 0 S 20 -10 20 0', 'd', 1, 0.5)).toThrow(/smooth/);
    expect(() => P.split('M0 0 Q 5 10 10 0 T 20 0', 'd', 1, 0.5)).toThrow(/smooth/);
    expect(() => P.remove('M0 0 Q 5 10 10 0 Q 15 -10 20 0 T 30 0', 'd', 1)).toThrow(/smooth/);
    expect(() => P.remove('M0 0 Q5 10 10 0 T 20 0', 'd', 0)).toThrow(/smooth/);
    expect(() => P.remove('M0 0 C0 10 10 10 10 0 S 20 -10 20 0', 'd', 0)).toThrow(/smooth/);
    expect(P.split('M0 0 L10 0 S 20 -10 20 0', 'd', 1, 0.5)).toBe('M0 0 L 5 0 L 10 0 S 20 -10 20 0');
  });
  it('merges a curve and a following line the same way in either spelling, rounding to dp (C2.14)', () => {
    expect(P.remove('M0 0 C 0 10 10 10 10 0 L 20 0', 'd', 1)).toBe('M0 0 C 0 10 20 0 20 0');
    expect(P.remove('M0 0 C 0 10 10 10 10 0 l 10 0', 'd', 1)).toBe('M0 0 c 0 10 20 0 20 0');
    expect(P.remove('M0 0 Q5 5 10 0 Q15 -5 20 0', 'd', 1, 2)).toBe('M0 0 C 3.33 3.33 16.67 -3.33 20 0');
  });
  it('refuses to leave a subpath with one vertex or to split onto an end (C2.14)', () => {
    expect(() => P.remove('M0 0 L10 0 M20 20 L30 30', 'd', 1)).toThrow(/min-vertices/);
    expect(() => P.remove('M0 0 L10 0 M20 20 L30 30', 'd', 2)).toThrow(/min-vertices/);
    expect(() => P.remove('M0 0 L5 0 z m 5 5 l 1 1', 'd', 0)).toThrow(/min-vertices/);
    expect(() => P.split('M 60 25 L 80 25', 'd', 1, 0.9998779296875, 2)).toThrow(/end/);
  });
  it('samples arcs, S and T for the nearest segment (C2.14)', () => {
    const a = P.sampler('M 60 25 A 10 10 0 0 0 80 25').at(1, 0.5), s = P.sampler('M0 0 C0 10 10 10 10 0 S 20 -10 20 0').at(2, 0.5);
    expect([a.x, a.y, s.x, s.y].map((v: number) => Math.round(v * 1e6) / 1e6)).toEqual([70, 35, 15, -7.5]);
  });
});
