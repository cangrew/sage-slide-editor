import { describe, expect, it } from 'vitest';
import { expandPreset, parsePreset, type Preset } from '../src/index.ts';

const raw = (patch: Record<string, unknown> = {}) => ({
  format: 'sage-preset/1', id: 'fly-in', name: 'Fly In', category: 'entrance', dur: 0.6,
  params: {
    distance: { type: 'number', default: 200, min: 0, max: 2000 },
    direction: { type: 'enum', default: 'left', values: { left: { x: -1, y: 0 }, right: { x: 1, y: 0 } } },
    tint: { type: 'color', default: 'red' },
  },
  calls: [{
    fn: 'anim', at: 0, dur: 'dur', ease: 'out', stagger: 0.05,
    kf: [
      { opacity: 0, rotate: '-10deg', scale: 0.5, translate: '{direction.x * distance}px {direction.y * distance}px' },
      { opacity: 1, rotate: '0deg', scale: 1, translate: '0px 0px' },
    ],
  }, {
    fn: 'anim', sub: ' .w', at: 'dur / 2', dur: 'dur / 4', kf: [{ filter: 'drop-shadow(0 0 4px {tint})' }, { filter: 'none' }],
  }],
  ...patch,
});

const load = (patch: Record<string, unknown> = {}): Preset => {
  const { preset, problems } = parsePreset(raw(patch));
  if (!preset) throw new Error(problems.join('\n'));
  return preset;
};

describe('expandPreset', () => {
  it('fly-in left at distance 200 gives translate -200px 0px', () => {
    const r = expandPreset(load(), { params: { direction: 'left', distance: 200 } });
    expect(r.problems).toEqual([]);
    expect(r.calls?.[0]?.kf[0]?.translate).toBe('-200px 0px');
    expect(r.calls?.[0]).toMatchObject({ fn: 'anim', at: 0, dur: 0.6, ease: 'out', stagger: 0.05, kind: 'entrance' });
  });

  it('a dur override feeds every call expression', () => {
    const r = expandPreset(load(), { dur: 2 });
    expect(r.calls?.map(c => [c.at, c.dur])).toEqual([[0, 2], [1, 0.5]]);
  });

  it('clamps a number param and reports it', () => {
    const r = expandPreset(load(), { params: { distance: 5000 } });
    expect(r.calls?.[0]?.kf[0]?.translate).toBe('-2000px 0px');
    expect(r.problems).toEqual(['params.distance: 5000 is clamped to 2000']);
  });

  it('reports unknown params and bad enum values, falling back to defaults', () => {
    const r = expandPreset(load(), { params: { speed: 2, direction: 'up' } });
    expect(r.calls?.[0]?.kf[0]?.translate).toBe('-200px 0px');
    expect(r.problems).toEqual(['params.speed: unknown param', 'params.direction: "up" is not among left, right']);
  });

  it('reports dur as reserved, as a declared param or a given one, and keeps the preset dur', () => {
    const doc = load({ params: { ...raw().params, dur: { type: 'number', default: 9 } } });
    const r = expandPreset(doc, { params: { dur: 5 } });
    expect(r.problems).toEqual(['params.dur: dur is reserved']);
    expect(r.calls?.[0]?.dur).toBe(0.6);
    expect(expandPreset(load(), { params: { dur: 9 } }).problems).toEqual(['params.dur: dur is reserved']);
  });

  it('rejects an unsafe substituted value', () => {
    const doc = load({ params: { c: { type: 'color', default: 'url' } }, calls: [{ fn: 'anim', dur: 1, kf: [{ filter: '{c}(#x)' }] }] });
    const r = expandPreset(doc);
    expect(r.calls).toBeNull();
    expect(r.problems).toEqual(['calls.0.kf.0.filter: url() is not allowed']);
  });

  it('rejects an entrance whose keyframes do not end at opacity 1', () => {
    const r = expandPreset(load({ calls: [{ fn: 'anim', dur: 1, kf: [{ opacity: 0 }, { opacity: 0.5 }] }] }));
    expect(r.calls).toBeNull();
    expect(r.problems).toEqual(['calls.0.kf: an entrance ends at opacity 1']);
  });

  it('rejects an entrance that fades in and leaves opacity out of its final keyframe', () => {
    const r = expandPreset(load({ calls: [{ fn: 'anim', dur: 1, kf: [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { offset: 1 }] }] }));
    expect(r.calls).toBeNull();
    expect(r.problems).toEqual(['calls.0.kf: an entrance ends at opacity 1']);
  });

  it('falls back to the default for an overlong colour param', () => {
    const r = expandPreset(load(), { params: { tint: `rgb(${' '.repeat(300)}1 2 3)` } });
    expect(r.problems).toEqual(['params.tint: is not a CSS colour of at most 256 characters']);
    expect(r.calls?.[1]?.kf[0]?.filter).toBe('drop-shadow(0 0 4px red)');
  });

  it('rejects offsets outside 0..1 or out of order in a preset parsePreset did not check', () => {
    const base = load();
    const withKf = (kf: readonly Record<string, number>[]): Preset =>
      ({ ...base, calls: [{ ...base.calls[0]!, kf }] }) as Preset;
    const big = expandPreset(withKf([{ offset: 5, opacity: 1 }]));
    expect(big.calls).toBeNull();
    expect(big.problems).toEqual(['calls.0.kf.0.offset: 5 is not between 0 and 1']);
    const order = expandPreset(withKf([{ offset: 0.6, opacity: 0 }, { offset: 0.3, opacity: 1 }]));
    expect(order.problems).toEqual(['calls.0.kf.1.offset: 0.3 is below the previous offset 0.6']);
  });

  it('holds a literal call dur of 0 to the same bound as an evaluated one', () => {
    const r = expandPreset(load({ calls: [{ fn: 'anim', dur: 0, kf: [{ opacity: 1 }] }] }));
    expect(r.calls).toBeNull();
    expect(r.problems).toEqual(['calls.0.dur: 0 is not between 0 and 60 s']);
  });

  it('rejects evaluated times outside the literal bounds', () => {
    const k = { k: { type: 'number', default: 1e6 } };
    const big = expandPreset(load({ params: k, calls: [{ fn: 'anim', dur: 'dur * k', kf: [{ opacity: 1 }] }] }));
    expect(big.calls).toBeNull();
    expect(big.problems).toEqual(['calls.0.dur: 600000 is not between 0 and 60 s']);
    const neg = expandPreset(load({ calls: [{ fn: 'anim', at: '0 - dur', dur: 1, kf: [{ opacity: 1 }] }] }));
    expect(neg.problems).toEqual(['calls.0.at: -0.6 is not between 0 and 60 s']);
  });

  it('rel marks opacity, rotate and scale, and never translate', () => {
    const r = expandPreset(load());
    expect(r.calls?.[0]?.rel).toEqual(['opacity', 'rotate', 'scale']);
    expect(r.calls?.[1]?.rel).toEqual([]);
  });

  it('is deterministic', () => {
    const args = { params: { direction: 'right', distance: 120, tint: 'var(--a1)' }, dur: 1.2 };
    const a = expandPreset(load(), args);
    expect(expandPreset(load(), args)).toEqual(a);
    expect(a).toMatchSnapshot();
  });
});
