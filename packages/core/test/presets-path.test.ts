import { describe, expect, it } from 'vitest';
import { expandPreset, parsePreset, samplePath, type Preset } from '../src/index.ts';

/** Reference arc length by dense uniform sampling of a cubic Bezier. */
function cubicReference(p: number[][], steps = 20000): number {
  const at = (t: number, k: number) => (1 - t) ** 3 * p[0]![k]! + 3 * (1 - t) ** 2 * t * p[1]![k]!
    + 3 * (1 - t) * t ** 2 * p[2]![k]! + t ** 3 * p[3]![k]!;
  let len = 0;
  for (let i = 1; i <= steps; i++) {
    const [a, b] = [(i - 1) / steps, i / steps];
    len += Math.hypot(at(b, 0) - at(a, 0), at(b, 1) - at(a, 1));
  }
  return len;
}

describe('samplePath', () => {
  it('a line gives even offsets and translates relative to the start', () => {
    const r = samplePath('M 10 10 L 110 10', { count: 5 });
    expect(r.problem).toBeUndefined();
    expect(r.kf?.map(k => k.offset)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(r.kf?.map(k => k.translate)).toEqual(['0px 0px', '25px 0px', '50px 0px', '75px 0px', '100px 0px']);
  });

  it('cubic length is within 0.5% of a reference', () => {
    const p = [[0, 0], [40, 160], [160, -80], [200, 60]];
    const r = samplePath(`M${p[0]} C${p[1]} ${p[2]} ${p[3]}`);
    const ref = cubicReference(p);
    expect(Math.abs(r.length - ref) / ref).toBeLessThan(0.005);
    expect(r.kf).toHaveLength(32);
  });

  it('relative and absolute commands give the same output', () => {
    const abs = samplePath('M 10 20 L 60 20 H 80 V 70 C 90 80 100 90 120 70 Q 130 50 140 70 Z');
    const rel = samplePath('m 10 20 l 50 0 h 20 v 50 c 10 10 20 20 40 0 q 10 -20 20 0 z');
    expect(rel).toEqual(abs);
    expect(abs.kf?.at(-1)?.translate).toBe('0px 0px');
  });

  it('a polyline samples like the matching d, and return adds a final rest keyframe', () => {
    const poly = samplePath([[0, 0], [30, 0], [30, 40]], { count: 3, return: true });
    expect(poly).toEqual(samplePath('M0 0 L30 0 L30 40', { count: 3, return: true }));
    expect(poly.kf).toEqual([
      { offset: 0, translate: '0px 0px' },
      { offset: 0.2917, translate: '30px 5px' },
      { offset: 0.5833, translate: '30px 40px' },
      { offset: 1, translate: '0px 0px' },
    ]);
  });

  it('malformed d gives a problem', () => {
    for (const d of ['', 'L 1 2', 'M 0 0 L 10', 'M 0 0 X 5 5', 'M 0 0 Z 4', 'M 0 0 L 1 1 M 5 5 L 6 6', 'M0 0 L1e999 0']) {
      const r = samplePath(d);
      expect(r.kf, d).toBeNull();
      expect(r.problem, d).toBeTypeOf('string');
    }
    expect(samplePath([[0, 0], [Number.NaN, 1]]).problem).toMatch(/finite/);
    expect(samplePath('M0 0 L1e6 0').problem).toBe('number out of range: 1e6');
  });

  it('points with non-number coordinates give a problem', () => {
    const bad = [[['5', '0'], ['15', '0']], [[null, null], [true, true]], [[[0], [0]], [[10], [0]]]];
    for (const points of bad) {
      const r = samplePath(points as unknown as number[][]);
      expect(r.kf).toBeNull();
      expect(r.problem).toMatch(/finite/);
    }
  });

  it('a return is skipped when the path closes up to rounding', () => {
    const r = samplePath('m0 0 l0.1 0 l0.2 0 l-0.3 0', { return: true });
    expect(r.kf).toHaveLength(32);
    expect(r.kf?.slice(-2).map(k => k.offset)).not.toEqual([1, 1]);
  });

  it('a non-finite count falls back to the default', () => {
    expect(samplePath('M0 0 L10 0', { count: Number.NaN }).kf).toHaveLength(32);
    expect(samplePath('M0 0 L10 0', { count: Number.POSITIVE_INFINITY }).kf).toHaveLength(32);
  });

  it('the last keyframe is the path end with non-integer coordinates', () => {
    const r = samplePath('M0 0 L329.31 752.05 L428.1 150.41');
    expect(r.kf?.at(-1)).toEqual({ offset: 1, translate: '428.1px 150.41px' });
  });

  it('64 cubics with large coordinates sample quickly', () => {
    const c = (i: number) => `C${i * 1500} 99000 ${i * 1500 + 500} -99000 ${(i + 1) * 1500} 0`;
    const t0 = performance.now();
    const r = samplePath(`M0 0 ${Array.from({ length: 64 }, (_, i) => c(i)).join(' ')}`);
    expect(r.kf).toHaveLength(32);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('more than 64 segments is rejected', () => {
    const d = (n: number) => `M0 0 ${Array.from({ length: n }, (_, i) => `L${i + 1} ${i % 2}`).join(' ')}`;
    expect(samplePath(d(64)).kf).not.toBeNull();
    expect(samplePath(d(65)).problem).toBe('more than 64 segments');
    expect(samplePath(Array.from({ length: 66 }, (_, i) => [i, 0])).problem).toBe('more than 64 segments');
  });
});

describe('expandPreset with path:true', () => {
  const preset = (): Preset => {
    const { preset: p, problems } = parsePreset({
      format: 'sage-preset/1', id: 'path-line', name: 'Line', category: 'path', dur: 1,
      calls: [{ fn: 'anim', dur: 'dur', path: true, kf: [{ translate: '0px 0px' }, { translate: '100px 0px' }] }],
    });
    if (!p) throw new Error(problems.join('\n'));
    return p;
  };

  it('replaces the authored keyframes with sampled translate keyframes', () => {
    const r = expandPreset(preset(), { params: { d: 'M0 0 L0 300', return: true } });
    expect(r.problems).toEqual([]);
    expect(r.calls?.[0]?.kf).toHaveLength(32);
    expect(r.calls?.[0]?.kf.at(-2)).toEqual({ offset: 0.5, translate: '0px 300px' });
    expect(r.calls?.[0]?.rel).toEqual([]);
  });

  it('a bad path is a problem and keeps the authored keyframes', () => {
    const r = expandPreset(preset(), { params: { points: [[0, 0]] } });
    expect(r.problems).toEqual(['params.points: a path needs at least 2 points']);
    expect(r.calls?.[0]?.kf).toEqual([{ translate: '0px 0px' }, { translate: '100px 0px' }]);
  });

  it('a return that is not a boolean is a problem and samples without a return', () => {
    const r = expandPreset(preset(), { params: { d: 'M0 0 L0 300', return: 'yes' } });
    expect(r.problems).toEqual(['params.return: is not a boolean']);
    expect(r.calls?.[0]?.kf.at(-1)).toEqual({ offset: 1, translate: '0px 300px' });
  });

  it('a preset with a path call may not declare a path param', () => {
    const r = parsePreset({
      format: 'sage-preset/1', id: 'path-d', name: 'D', category: 'path', dur: 1,
      params: { d: { type: 'number', default: 1 } },
      calls: [{ fn: 'anim', dur: 1, path: true, kf: [{ translate: '0px 0px' }] }],
    });
    expect(r.problems).toEqual(['params.d: d is read by the motion path']);
  });
});

describe('path params on a preset without path:true', () => {
  const { preset } = parsePreset({
    format: 'sage-preset/1', id: 'fade', name: 'Fade', category: 'entrance', dur: 1,
    params: { d: { type: 'number', default: 0.5 } },
    calls: [{ fn: 'anim', dur: 'd', kf: [{ opacity: 0 }, { opacity: 1 }] }],
  });

  it('reports them as unknown params', () => {
    const r = expandPreset(preset!, { params: { points: [[0, 0], [1, 1]], return: true } });
    expect(r.problems).toEqual(['params.points: unknown param', 'params.return: unknown param']);
  });

  it('lets the preset declare its own param named d', () => {
    const r = expandPreset(preset!, { params: { d: 0.25 } });
    expect(r.problems).toEqual([]);
    expect(r.calls?.[0]?.dur).toBe(0.25);
  });
});
