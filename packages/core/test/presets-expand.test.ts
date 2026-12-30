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

  const pulse = (patch: Record<string, unknown> = {}) => load({
    id: 'pulse', category: 'emphasis', params: {},
    calls: [{ fn: 'anim', dur: 1, kf: [{ scale: 1 }, { scale: 1.2 }, { scale: 1 }] }], ...patch,
  });

  it('repeat 3 gives evenly spaced offsets', () => {
    const r = expandPreset(pulse(), { repeat: 3 });
    expect(r.problems).toEqual([]);
    const offsets = r.calls?.[0]?.kf.map(k => k.offset as number) ?? [];
    const want = [0, 1, 2, 2, 3, 4, 4, 5, 6].map(n => n / 6);
    expect(offsets).toHaveLength(want.length);
    offsets.forEach((o, i) => expect(o).toBeCloseTo(want[i]!, 9));
    expect(r.calls?.[0]?.kf.map(k => k.scale)).toEqual([1, 1.2, 1, 1, 1.2, 1, 1, 1.2, 1]);
    expect(r.calls?.[0]?.dur).toBe(1);
  });

  it('repeat keeps explicit offsets and fills the missing ones between them', () => {
    const doc = pulse({ calls: [{ fn: 'anim', dur: 1, kf: [{ scale: 1 }, { offset: 0.8, scale: 2 }, { scale: 1.5 }, { scale: 1 }] }] });
    const offsets = expandPreset(doc, { repeat: 2 }).calls?.[0]?.kf.map(k => k.offset);
    expect(offsets).toEqual([0, 0.4, 0.45, 0.5, 0.5, 0.9, 0.95, 1]);
  });

  it('repeat on an entrance gives a problem and plays once', () => {
    const r = expandPreset(load(), { repeat: 2 });
    expect(r.problems).toEqual(['repeat: only emphasis presets repeat']);
    expect(r.calls?.[0]?.kf).toHaveLength(2);
  });

  it('repeat on a single-keyframe call gives a problem and plays that call once', () => {
    const doc = pulse({ calls: [
      { fn: 'anim', dur: 1, kf: [{ scale: 1.2 }] },
      { fn: 'anim', dur: 1, kf: [{ scale: 1 }, { scale: 1.2 }] },
    ] });
    const r = expandPreset(doc, { repeat: 3 });
    expect(r.problems).toEqual(['calls.0.kf: a call needs at least 2 keyframes to repeat, so it plays once']);
    expect(r.calls?.[0]?.kf).toEqual([{ scale: 1.2 }]);
    expect(r.calls?.[1]?.kf).toHaveLength(6);
  });

  it('repeat on a call with an open first or last offset gives a problem and plays it once', () => {
    const doc = pulse({ calls: [
      { fn: 'anim', dur: 1, kf: [{ offset: 0.2, scale: 1.2 }, { offset: 0.6, scale: 1 }] },
      { fn: 'anim', dur: 1, kf: [{ scale: 1 }, { offset: 0.5, scale: 1.2 }] },
      { fn: 'anim', dur: 1, kf: [{ offset: 0, scale: 1 }, { offset: 1, scale: 1.2 }] },
    ] });
    const r = expandPreset(doc, { repeat: 2 });
    const note = (i: number) => `calls.${i}.kf: a repeated call needs its first offset at 0 and its last at 1, so it plays once`;
    expect(r.problems).toEqual([note(0), note(1)]);
    expect(r.calls?.[0]?.kf).toEqual([{ offset: 0.2, scale: 1.2 }, { offset: 0.6, scale: 1 }]);
    expect(r.calls?.[1]?.kf).toHaveLength(2);
    expect(r.calls?.[2]?.kf.map(k => k.offset)).toEqual([0, 0.5, 0.5, 1]);
  });

  it('repeat outside 1 to 10 gives a problem', () => {
    const r = expandPreset(pulse(), { repeat: 11 });
    expect(r.problems).toEqual(['repeat: 11 is not a whole number from 1 to 10']);
    expect(r.calls?.[0]?.kf).toHaveLength(3);
  });

  it('a bad ease gives a problem', () => {
    const r = expandPreset(pulse({ calls: [{ fn: 'anim', dur: 1, ease: 'bouncy', kf: [{ scale: 1 }] }] }));
    expect(r.calls).toBeNull();
    expect(r.problems).toEqual(['calls.0.ease: "bouncy" is not an ease name, cubic-bezier(), steps() or linear']);
  });

  it('cubic-bezier, steps() and linear pass through', () => {
    for (const ease of ['cubic-bezier(.34, 1.56, .64, 1)', 'steps(4, jump-end)', 'linear', 'spring', 'inOut']) {
      const r = expandPreset(pulse({ calls: [{ fn: 'anim', dur: 1, ease, kf: [{ scale: 1 }] }] }));
      expect(r.problems).toEqual([]);
      expect(r.calls?.[0]?.ease).toBe(ease);
    }
  });

  it('ease functions WAAPI would reject give a problem', () => {
    for (const ease of ['cubic-bezier(2,0,3,1)', 'steps(0)', 'steps(1, jump-none)', 'linear(0%, 100%)', 'linear(1)',
      'cubic-bezier(1., 0, 0, 1)', 'linear(0, 1.)']) {
      const r = expandPreset(pulse({ calls: [{ fn: 'anim', dur: 1, ease, kf: [{ scale: 1 }] }] }));
      expect(r.calls, ease).toBeNull();
      expect(r.problems).toHaveLength(1);
    }
  });

  it('linear() with stops and padded cubic-bezier pass through', () => {
    for (const ease of ['linear(0, 0.25 50%, 1)', 'linear(0 0% 10%, 1)', 'cubic-bezier( 0, 0, 1, 1 )', 'steps(2, jump-none)']) {
      const r = expandPreset(pulse({ calls: [{ fn: 'anim', dur: 1, ease, kf: [{ scale: 1 }] }] }));
      expect(r.problems, ease).toEqual([]);
    }
  });

  it('type calls drop ease with a note', () => {
    const r = expandPreset(pulse({ calls: [{ fn: 'type', dur: 1, ease: 'out', kf: [{ type: 1 }] }] }));
    expect(r.problems).toEqual(['calls.0.ease: type calls ignore ease, so it is dropped']);
    expect(r.calls?.[0]).not.toHaveProperty('ease');
  });
});
