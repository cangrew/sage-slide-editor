import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRESETS, isPresetStep, lowerPresetStep, parsePreset, presetCatalog, type Preset,
} from '../src/index.ts';

const doc = (id: string, patch: Record<string, unknown> = {}) => ({
  format: 'sage-preset/1', id, name: 'Fade', category: 'entrance', dur: 0.5,
  params: { from: { type: 'number', default: 0, min: 0, max: 1 } },
  calls: [{ fn: 'anim', dur: 'dur', kf: [{ opacity: '{from}' }, { opacity: 1 }] }],
  ...patch,
});

const builtin = (id: string, patch: Record<string, unknown> = {}): Preset => {
  const { preset, problems } = parsePreset(doc(id, patch));
  if (!preset) throw new Error(problems.join('\n'));
  return preset;
};

describe('presetCatalog', () => {
  it('lists the shipped built-ins under the builtin scope', () => {
    expect(presetCatalog(undefined, BUILTIN_PRESETS).catalog.get('fly-in')?.scope).toBe('builtin');
  });

  it('a talk preset wins over a built-in, with a shadow note', () => {
    const r = presetCatalog({ fade: doc('fade', { dur: 2 }) }, [builtin('fade'), builtin('pop')]);
    expect(r.catalog.get('fade')).toMatchObject({ scope: 'talk', doc: { dur: 2 } });
    expect(r.catalog.get('pop')?.scope).toBe('builtin');
    expect(r.notes).toEqual(['presets.fade: shadows the built-in preset "fade"']);
    expect(r.problems).toEqual([]);
  });

  it('an invalid talk doc is reported without throwing', () => {
    const r = presetCatalog({ bad: { format: 'sage-preset/1', code: 'alert(1)' }, odd: 42, ok: doc('ok') }, []);
    expect([...r.catalog.keys()]).toEqual(['ok']);
    expect(r.problems.some(p => p.startsWith('presets.bad.code:'))).toBe(true);
    expect(r.problems.some(p => p.startsWith('presets.odd:'))).toBe(true);
  });

  it('a talk preset whose id does not match its key is reported', () => {
    const r = presetCatalog({ fade: doc('other') }, []);
    expect(r.catalog.size).toBe(0);
    expect(r.problems).toEqual(['presets.fade.id: "other" does not match its key "fade"']);
  });

  it('a raw "__proto__" key is reported, not dropped', () => {
    const raw = JSON.parse(`{"__proto__": ${JSON.stringify(doc('x'))}, "ok": ${JSON.stringify(doc('ok'))}}`);
    const r = presetCatalog(raw, []);
    expect([...r.catalog.keys()]).toEqual(['ok']);
    expect(r.problems).toEqual(['presets.__proto__.id: "x" does not match its key "__proto__"']);
  });

  it('a missing or non-object presets member gives only the built-ins', () => {
    expect([...presetCatalog(undefined, [builtin('pop')]).catalog.keys()]).toEqual(['pop']);
    expect(presetCatalog([1], []).problems).toEqual(['presets: is not an object of presets by id']);
  });
});

describe('lowerPresetStep', () => {
  const { catalog } = presetCatalog({ fade: doc('fade') }, []);

  it('isPresetStep tells preset steps from effect steps', () => {
    expect(isPresetStep({ sel: '#x', preset: 'fade' })).toBe(true);
    expect(isPresetStep({ sel: '#x', effect: 'in', t: 0 })).toBe(false);
    expect(isPresetStep(null)).toBe(false);
  });

  it('lowers with the preset defaults', () => {
    const r = lowerPresetStep({ sel: '#x', preset: 'fade' }, catalog);
    expect(r.problems).toEqual([]);
    expect(r.calls?.[0]).toMatchObject({ dur: 0.5, kf: [{ opacity: 0 }, { opacity: 1 }], rel: ['opacity'] });
  });

  it('step overrides win', () => {
    const r = lowerPresetStep({ sel: '#x', preset: 'fade', params: { from: 0.25 }, dur: 1.5 }, catalog);
    expect(r.calls?.[0]).toMatchObject({ dur: 1.5, kf: [{ opacity: 0.25 }, { opacity: 1 }] });
  });

  it('an unknown id gives a problem', () => {
    const r = lowerPresetStep({ sel: '#x', preset: 'fade-inn' }, catalog);
    expect(r).toEqual({ calls: null, problems: ['preset: "fade-inn" is not a known preset'] });
  });

  it('params that are not an object give a problem', () => {
    const r = lowerPresetStep({ sel: '#x', preset: 'fade', params: [1] }, catalog);
    expect(r).toEqual({ calls: null, problems: ['params: is not an object'] });
  });

  it('a dur that is not a number gives its own problem', () => {
    for (const dur of ['0.5', null, Number.NaN]) {
      const r = lowerPresetStep({ sel: '#x', preset: 'fade', dur }, catalog);
      expect(r).toEqual({ calls: null, problems: ['dur: is not a number'] });
    }
  });
});
