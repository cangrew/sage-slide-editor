// rebasePatches: carry undo patches across later disjoint edits (Claude's writes), and
// refuse when a later edit touches the same bytes or inserts at the same point.
import { describe, expect, it } from 'vitest';
import { applyPatches, EditError, type Patch } from '../src/patch.ts';
import { rebasePatches } from '../src/rebase.ts';

const p = (start: number, end: number, newText: string, file = 'a.html'): Patch => ({ file, range: [start, end], newText });

describe('rebasePatches table', () => {
  const cases: Array<{ name: string; inverse: Patch[]; steps: Patch[][]; want: Patch[] | null }> = [
    { name: 'no steps', inverse: [p(2, 4, 'x')], steps: [], want: [p(2, 4, 'x')] },
    { name: 'patch before a step is unchanged', inverse: [p(2, 4, 'x')], steps: [[p(6, 8, 'long text')]], want: [p(2, 4, 'x')] },
    { name: 'patch touching a later step is unchanged', inverse: [p(2, 4, 'x')], steps: [[p(4, 6, 'abc')]], want: [p(2, 4, 'x')] },
    { name: 'patch after a growing step shifts right', inverse: [p(10, 12, 'x')], steps: [[p(2, 4, 'abcd')]], want: [p(12, 14, 'x')] },
    { name: 'patch after a shrinking step shifts left', inverse: [p(10, 12, 'x')], steps: [[p(2, 6, '')]], want: [p(6, 8, 'x')] },
    { name: 'patch right after a step shifts', inverse: [p(4, 6, 'x')], steps: [[p(2, 4, '')]], want: [p(2, 4, 'x')] },
    { name: 'insert before a step', inverse: [p(3, 3, 'x')], steps: [[p(5, 5, 'yy')]], want: [p(3, 3, 'x')] },
    { name: 'insert after an insert', inverse: [p(5, 5, 'x')], steps: [[p(3, 3, 'yy')]], want: [p(7, 7, 'x')] },
    { name: 'insert at a step start is unchanged', inverse: [p(4, 4, 'x')], steps: [[p(4, 6, 'abc')]], want: [p(4, 4, 'x')] },
    { name: 'insert at a step end shifts', inverse: [p(6, 6, 'x')], steps: [[p(4, 6, 'abc')]], want: [p(7, 7, 'x')] },
    { name: 'step insert at a patch end leaves it', inverse: [p(2, 4, 'x')], steps: [[p(4, 4, 'yy')]], want: [p(2, 4, 'x')] },
    { name: 'step insert at a patch start shifts it', inverse: [p(4, 6, 'x')], steps: [[p(4, 4, 'yy')]], want: [p(6, 8, 'x')] },
    { name: 'sums deltas of earlier patches in one step', inverse: [p(10, 11, 'x')], steps: [[p(1, 2, 'ab'), p(5, 8, ''), p(12, 13, 'zzzz')]], want: [p(8, 9, 'x')] },
    { name: 'composes several steps', inverse: [p(10, 11, 'x')], steps: [[p(0, 0, 'ab')], [p(0, 4, '')]], want: [p(8, 9, 'x')] },
    { name: 'other files are untouched', inverse: [p(10, 12, 'x', 'b.html')], steps: [[p(0, 4, '', 'a.html')]], want: [p(10, 12, 'x', 'b.html')] },
    { name: 'each patch shifts independently', inverse: [p(1, 2, 'x'), p(10, 12, 'y')], steps: [[p(5, 5, 'abc')]], want: [p(1, 2, 'x'), p(13, 15, 'y')] },
    { name: 'overlap refused', inverse: [p(2, 6, 'x')], steps: [[p(4, 8, 'y')]], want: null },
    { name: 'containment refused', inverse: [p(2, 8, 'x')], steps: [[p(4, 5, 'y')]], want: null },
    { name: 'insert inside a step refused', inverse: [p(5, 5, 'x')], steps: [[p(4, 6, 'y')]], want: null },
    { name: 'step insert inside a patch refused', inverse: [p(4, 6, 'x')], steps: [[p(5, 5, 'y')]], want: null },
    { name: 'same-point insert refused', inverse: [p(5, 5, 'x')], steps: [[p(5, 5, 'y')]], want: null },
    { name: 'overlap after a shift refused', inverse: [p(10, 12, 'x')], steps: [[p(0, 0, 'ab')], [p(11, 13, 'z')]], want: null },
  ];
  for (const c of cases) it(c.name, () => expect(rebasePatches(c.inverse, c.steps)).toEqual(c.want));

  it('does not mutate its inputs', () => {
    const inverse = [p(10, 12, 'x')], steps = [[p(2, 4, 'abcd')]];
    rebasePatches(inverse, steps);
    expect(inverse).toEqual([p(10, 12, 'x')]);
    expect(steps).toEqual([[p(2, 4, 'abcd')]]);
  });
});

describe('rebasePatches input validation', () => {
  const code = (fn: () => unknown): string | undefined => {
    try { fn(); } catch (e) { return e instanceof EditError ? e.code : 'other'; }
    return undefined;
  };
  const badRanges: Array<[string, [number, number]]> = [
    ['NaN', [NaN, NaN]],
    ['reversed', [5, 2]],
    ['negative', [-1, 2]],
    ['non-integer', [1.5, 3]],
    ['infinite', [0, Infinity]],
  ];
  for (const [name, range] of badRanges) {
    it(`refuses a ${name} range in the inverse`, () => {
      expect(code(() => rebasePatches([{ file: 'a.html', range, newText: '' }], [[p(0, 0, 'abc')]]))).toBe('bad-range');
    });
    it(`refuses a ${name} range in a step`, () => {
      expect(code(() => rebasePatches([p(10, 12, 'x')], [[{ file: 'a.html', range, newText: 'abc' }]]))).toBe('bad-range');
    });
  }
  it('refuses a malformed later step even after an earlier conflict-free step', () => {
    expect(code(() => rebasePatches([p(10, 12, 'x')], [[p(0, 0, 'a')], [p(4, 1, '')]]))).toBe('bad-range');
  });
  it('refuses a step whose patches overlap each other', () => {
    expect(code(() => rebasePatches([p(2, 4, 'x')], [[p(0, 1, 'abc'), p(0, 1, 'abc')]]))).toBe('overlap');
    expect(code(() => rebasePatches([p(20, 24, 'x')], [[p(0, 5, ''), p(3, 8, 'y')]]))).toBe('overlap');
  });
  it('refuses an inverse whose patches overlap each other', () => {
    expect(code(() => rebasePatches([p(2, 6, 'x'), p(4, 8, 'y')], []))).toBe('overlap');
  });
  it('accepts touching patches, same-point inserts within a set, and overlaps across files', () => {
    expect(rebasePatches([p(2, 4, 'x'), p(4, 6, 'y')], [[p(0, 0, 'a'), p(0, 0, 'b')]])).toEqual([p(4, 6, 'x'), p(6, 8, 'y')]);
    expect(rebasePatches([p(2, 6, 'x'), p(3, 5, 'y', 'b.html')], [])).toEqual([p(2, 6, 'x'), p(3, 5, 'y', 'b.html')]);
  });
});

/** A small seeded PRNG (mulberry32), so failures reproduce. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Strictly separated ranges over `text`, dealt at random to two disjoint patch sets. */
function disjointPair(rand: () => number, text: string): [Patch[], Patch[]] {
  const points = [...new Set(Array.from({ length: 12 }, () => Math.floor(rand() * (text.length + 1))))].sort((x, y) => x - y);
  const left: Patch[] = [], right: Patch[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    const start = points[i]!, end = rand() < 0.3 ? start : points[i + 1]!;
    const word = 'XYZW'.slice(0, Math.floor(rand() * 4));
    (rand() < 0.5 ? left : right).push(p(start, end, word));
  }
  return [left, right];
}

describe('rebasePatches commutation', () => {
  it('disjoint patch sets commute through each other', () => {
    const rand = rng(126);
    for (let n = 0; n < 500; n++) {
      const text = 'abcdefghijklmnopqrstuvwxyz0123456789'.slice(0, 5 + Math.floor(rand() * 30));
      const [inverse, step] = disjointPair(rand, text);
      const inverseAfter = rebasePatches(inverse, [step]);
      const stepAfter = rebasePatches(step, [inverse]);
      expect(inverseAfter, `case ${n}`).not.toBeNull();
      expect(stepAfter, `case ${n}`).not.toBeNull();
      const viaStep = applyPatches(applyPatches(text, step), inverseAfter!);
      const viaInverse = applyPatches(applyPatches(text, inverse), stepAfter!);
      expect(viaStep, `case ${n}`).toBe(viaInverse);
    }
  });
});
