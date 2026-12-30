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

  it.each(['dur', 'repeat', 'stagger'])('rejects a non-numeric %s', (key) => {
    expect(checkBuildStep({ sel: '#a', t: 0, effect: 'in', [key]: '1s' }).errors).toEqual([`${key} must be a number`]);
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
