import { describe, expect, it } from 'vitest';
import { BUILD_EFFECTS, STEP_KEYS, checkBuildStep, lowerStep, resolveAnchors, type LoweredStep } from '../src/builds.ts';
import { presetCatalog } from '../src/presets/catalog.ts';

describe('checkBuildStep', () => {
  it('passes a plain effect step and a plain preset step', () => {
    expect(checkBuildStep({ sel: '#a', t: 0, effect: 'in', dur: 0.4, x: -20, ease: 'power2.out' })).toEqual({ errors: [], warnings: [] });
    expect(checkBuildStep({ sel: '#a', t: 1, preset: 'pop', params: { k: 1 }, start: 'after' })).toEqual({ errors: [], warnings: [] });
  });

  it('requires exactly one of effect or preset', () => {
    expect(checkBuildStep({ sel: '#a', t: 0, effect: 'in', preset: 'pop' }).errors).toEqual(['a step has both effect and preset; use one']);
    expect(checkBuildStep({ sel: '#a', t: 0 }).errors).toEqual(['a step needs an effect or a preset']);
  });

  it.each(['words', 'anim', 'set', 'fade'])('rejects the effect %s', (effect) => {
    expect(checkBuildStep({ sel: '#a', t: 0, effect }).errors).toEqual([`unknown effect "${effect}" (use in, out, show or hide)`]);
  });

  it('rejects a bad start', () => {
    expect(checkBuildStep({ sel: '#a', t: 0, effect: 'show', start: 'later' }).errors).toEqual(['start must be beat, with or after, not "later"']);
  });

  it.each(['t', 'dur', 'stagger'])('rejects a non-numeric or negative %s', (key) => {
    for (const bad of ['1s', -3, Number.NaN]) {
      expect(checkBuildStep({ sel: '#a', t: 0, effect: 'in', [key]: bad }).errors).toEqual([`${key} must be a number of 0 or more`]);
    }
    expect(checkBuildStep({ sel: '#a', t: 0, effect: 'in', [key]: 0 }).errors).toEqual([]);
  });

  it.each(['3', -2, 0, 2.5])('rejects the repeat %s', (repeat) => {
    expect(checkBuildStep({ sel: '#a', t: 0, effect: 'in', repeat }).errors).toEqual(['repeat must be a whole number of 1 or more']);
  });

  it('accepts a repeat of 1 or more', () => {
    expect(checkBuildStep({ sel: '#a', t: 0, effect: 'in', repeat: 3 }).errors).toEqual([]);
  });

  it.each([1, null])('rejects the preset %s', (preset) => {
    expect(checkBuildStep({ sel: '#a', t: 0, preset }).errors).toEqual(['preset must be a string']);
  });

  it('needs t only when the step starts at the beat', () => {
    expect(checkBuildStep({ sel: '#a', effect: 'in' }).errors).toEqual(['a step that starts at the beat needs t']);
    expect(checkBuildStep({ sel: '#a', effect: 'in', start: 'beat' }).errors).toEqual(['a step that starts at the beat needs t']);
    expect(checkBuildStep({ sel: '#a', preset: 'fly-in', start: 'after' }).errors).toEqual([]);
    expect(checkBuildStep({ sel: '#a', effect: 'in', start: 'with' }).errors).toEqual([]);
  });

  it('warns on unknown keys, including an effect param on the wrong effect', () => {
    const r = checkBuildStep({ sel: '#a', t: 0, effect: 'show', colour: 'red', x: 3 });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual(['unknown step key "colour"', 'unknown step key "x"']);
  });

  it('exports the effect table and the step keys', () => {
    expect(Object.keys(BUILD_EFFECTS)).toEqual(['in', 'out', 'show', 'hide']);
    expect(BUILD_EFFECTS.in).toContain('blur');
    expect(STEP_KEYS).toContain('preset');
  });
});

const fade = {
  format: 'sage-preset/1', id: 'fade', name: 'Fade', category: 'entrance', dur: 0.5, params: {},
  calls: [{ fn: 'anim', dur: 'dur', kf: [{ opacity: 0 }, { opacity: 1 }] }],
};
const { catalog } = presetCatalog({ fade }, []);

describe('lowerStep', () => {
  it('an effect step lowers to one in call with its options', () => {
    expect(lowerStep({ sel: '#x', effect: 'in', t: 0.2, x: -20, ease: 'out', stagger: 0.1 }, catalog)).toEqual({
      sel: '#x', start: 'beat', t: 0.2,
      x: [{ fn: 'in', at: 0, dur: 1, kf: [{ opacity: 0 }, { opacity: 1 }], ease: 'out', stagger: 0.1, kind: 'entrance', rel: ['opacity'], opts: { x: -20 } }],
    });
    expect(lowerStep({ sel: '#x', effect: 'hide', t: 1 }, catalog)?.x).toMatchObject([{ fn: 'hide', dur: 0.01, kind: 'exit' }]);
  });

  it('show and hide ignore dur, ease and stagger, as the engine and recorder do', () => {
    const [call] = lowerStep({ sel: '#x', effect: 'show', t: 0, dur: 2, ease: 'out', stagger: 0.5 }, catalog)?.x ?? [];
    expect(call).toEqual({ fn: 'show', at: 0, dur: 0.01, kf: [{ opacity: 0 }, { opacity: 1 }], kind: 'entrance', rel: ['opacity'] });
  });

  it('a preset step lowers through the catalog', () => {
    expect(lowerStep({ sel: '#x', preset: 'fade', start: 'after', dur: 2 }, catalog)).toEqual({
      sel: '#x', start: 'after', t: 0,
      x: [{ fn: 'anim', at: 0, dur: 2, kf: [{ opacity: 0 }, { opacity: 1 }], kind: 'entrance', rel: ['opacity'] }],
    });
  });

  it('an invalid step or an unknown preset lowers to null', () => {
    expect(lowerStep({ sel: '#x', t: 0, effect: 'in', preset: 'fade' }, catalog)).toBeNull();
    expect(lowerStep({ sel: '#x', t: 0, effect: 'in', start: 'later' }, catalog)).toBeNull();
    expect(lowerStep({ sel: '#x', t: 0, preset: 'nope' }, catalog)).toBeNull();
    expect(lowerStep({ t: 0, effect: 'in' }, catalog)).toBeNull();
  });
});

describe('resolveAnchors', () => {
  const call = (dur: number, stagger?: number) => ({ fn: 'in' as const, at: 0, dur, kf: [], kind: 'entrance' as const, rel: [], ...(stagger !== undefined ? { stagger } : {}) });
  const step = (start: LoweredStep['start'], t: number, dur: number, stagger?: number): LoweredStep => ({ sel: '#x', start, t, x: [call(dur, stagger)] });
  const one = () => 1;

  it('chains with and after steps', () => {
    const steps = [step('beat', 1, 0.5), step('with', 0, 2), step('after', 0, 1), step('after', 0.25, 1), step('beat', 0.5, 1)];
    expect(resolveAnchors(steps, 0, one)).toEqual([1, 1, 3, 4.25, 0.5]);
  });

  it('the first after waits for the JS end and a first with starts at the beat', () => {
    expect(resolveAnchors([step('after', 0, 1), step('with', 0, 1)], 2.5, one)).toEqual([2.5, 2.5]);
    expect(resolveAnchors([step('with', 0.5, 1)], 2.5, one)).toEqual([0.5]);
  });

  it('stagger extends the end by stagger x (n minus 1)', () => {
    const steps = [step('beat', 0, 1, 0.2), step('after', 0, 1)];
    expect(resolveAnchors(steps, 0, (sel) => (sel === '#x' ? 4 : 0))).toEqual([0, 1.6]);
    expect(resolveAnchors(steps, 0, () => 0)).toEqual([0, 1]);
  });
});
