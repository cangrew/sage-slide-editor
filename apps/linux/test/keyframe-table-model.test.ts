import { describe, expect, it } from 'vitest';
import {
  PresetEditError, openDraft, setKeyframeValue, type Keyframe, type PresetDraft,
} from '@sage/app-core/preset-editor';
import { PRESET_FORMAT, type Preset } from '@sage/app-core/preset-protocol';
import {
  addColumn, cellValue, checkOffset, clearColumn, commitOffset, impliedOffsets, keyframeColumns, offsetValue, pickableProps,
  shownColumns,
} from '../src/renderer/src/animations/keyframe-table-model.ts';

const draftOf = (kf: Keyframe[]): PresetDraft => openDraft({
  format: PRESET_FORMAT, id: 'test', name: 'Test', category: 'entrance', dur: 1, params: {},
  calls: [{ fn: 'anim', at: 0, dur: 'dur', kf: kf as Preset['calls'][number]['kf'] }],
});
const kfOf = (d: PresetDraft) => d.doc.calls[0]!.kf as Keyframe[];

describe('keyframe table columns', () => {
  it('unions the properties of every keyframe in whitelist order, leaving offset to its own row', () => {
    const kf: Keyframe[] = [{ offset: 0, scale: 0.5 }, { opacity: 1, translate: '10px 0' }, { scale: 1 }];
    expect(keyframeColumns(kf)).toEqual(['opacity', 'translate', 'scale']);
    expect(keyframeColumns([{ offset: 0 }, {}])).toEqual([]);
  });

  it('adds a picked column on the first keyframe and keeps it shown after its last value is blanked', () => {
    const picked = addColumn(draftOf([{ opacity: 0 }, { opacity: 1 }]), 0, 'rotate');
    expect(kfOf(picked)[0]!.rotate).toBe('0deg');
    expect(keyframeColumns(kfOf(picked))).toContain('rotate');
    const blanked = kfOf(setKeyframeValue(picked, 0, 0, 'rotate', cellValue('')));
    expect(keyframeColumns(blanked)).toEqual(['opacity']);
    expect(shownColumns(blanked, ['rotate'])).toEqual(['opacity', 'rotate']);
  });

  it('offers the whitelisted properties that are not columns yet', () => {
    expect(pickableProps(['opacity', 'scale'])).toEqual(['translate', 'rotate', 'filter', 'clipPath', 'draw', 'type']);
  });
});

describe('keyframe table cells', () => {
  it('turns a cleared cell into undefined so the property is deleted', () => {
    expect(cellValue('')).toBeUndefined();
    expect(cellValue('   ')).toBeUndefined();
  });

  it('deletes the property from the keyframe on a blank cell, and from every keyframe on a removed column', () => {
    const kf: Keyframe[] = [{ opacity: 0, scale: 0.5 }, { opacity: 1 }, { scale: 1 }];
    const blank = kfOf(setKeyframeValue(draftOf(kf), 0, 0, 'scale', cellValue('')));
    expect(Object.hasOwn(blank[0]!, 'scale')).toBe(false);
    expect(blank[2]!.scale).toBe(1);
    const cleared = kfOf(clearColumn(draftOf(kf), 0, kf, 'scale'));
    cleared.forEach((frame) => expect(Object.hasOwn(frame, 'scale')).toBe(false));
    expect(cleared.map((frame) => frame.opacity)).toEqual([0, 1, undefined]);
  });

  it('keeps numbers as numbers and anything else as CSS text', () => {
    expect(cellValue('0.5')).toBe(0.5);
    expect(cellValue('45deg')).toBe('45deg');
    expect(cellValue('1.')).toBe('1.');
  });
});

describe('keyframe table offsets', () => {
  it('spaces missing offsets evenly between the explicit ones, the first at 0 and the last at 1', () => {
    expect(impliedOffsets([{}, {}, {}])).toEqual([0, 0.5, 1]);
    const spaced = impliedOffsets([{}, { offset: 0.8 }, {}, {}, {}]);
    [0, 0.8, 0.8 + 0.2 / 3, 0.8 + 0.4 / 3, 1].forEach((o, i) => expect(spaced[i]).toBeCloseTo(o));
    expect(spaced).toHaveLength(5);
    expect(impliedOffsets([{}])).toEqual([1]);
  });

  it('accepts an offset in 0..1 between its explicit neighbours, and a cleared one', () => {
    const kf: Keyframe[] = [{ offset: 0.2 }, {}, { offset: 0.6 }];
    expect(() => checkOffset(kf, 1, 0.4)).not.toThrow();
    expect(() => checkOffset(kf, 1, 0.2)).not.toThrow();
    expect(() => checkOffset(kf, 0, undefined)).not.toThrow();
  });

  it('reads committed offset text as a number, blank as a cleared offset, and lets the check refuse junk', () => {
    const kf: Keyframe[] = [{ offset: 0.2 }, {}, { offset: 0.6 }];
    expect(offsetValue('0.45')).toBe(0.45);
    expect(offsetValue(' ')).toBeUndefined();
    expect(() => checkOffset(kf, 1, offsetValue('0.45'))).not.toThrow();
    expect(() => checkOffset(kf, 1, offsetValue('abc'))).toThrow(PresetEditError);
  });

  it('commits offset text, clearing only on a real blank and never on malformed text', () => {
    const kf: Keyframe[] = [{ offset: 0 }, { offset: 0.2 }, { offset: 1 }];
    const d = draftOf(kf);
    expect(kfOf(commitOffset(d, 0, kf, 1, '0.25'))[1]!.offset).toBe(0.25);
    expect(Object.hasOwn(kfOf(commitOffset(d, 0, kf, 1, ''))[1]!, 'offset')).toBe(false);
    ['0.25.', '0.2e', '-', '0.4-'].forEach((text) => expect(() => commitOffset(d, 0, kf, 1, text)).toThrow(PresetEditError));
    expect(kfOf(d)[1]!.offset).toBe(0.2);
  });

  it('refuses an offset outside 0..1 or out of order', () => {
    const kf: Keyframe[] = [{ offset: 0.2 }, {}, { offset: 0.6 }];
    expect(() => checkOffset(kf, 1, 0.1)).toThrow(PresetEditError);
    expect(() => checkOffset(kf, 1, 0.7)).toThrow(/between 0.2 and 0.6/);
    expect(() => checkOffset([{}, {}], 1, 1.5)).toThrow(/between 0 and 1/);
    expect(() => checkOffset([{}, {}], 0, -0.1)).toThrow(PresetEditError);
    expect(() => checkOffset([{}, {}], 0, Number.NaN)).toThrow(PresetEditError);
  });
});
