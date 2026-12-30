import { describe, expect, it } from 'vitest';
import { BUILD_EFFECTS, STEP_KEYS, checkBuildStep } from '../src/builds.ts';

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
