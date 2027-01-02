import { describe, expect, it } from 'vitest';
import { PresetEditError, type Keyframe } from '@sage/app-core/preset-editor';
import {
  cellValue, checkOffset, impliedOffsets, keyframeColumns, offsetValue, pickableProps,
} from '../src/renderer/src/animations/keyframe-table-model.ts';

describe('keyframe table columns', () => {
  it('unions the properties of every keyframe in whitelist order, leaving offset to its own row', () => {
    const kf: Keyframe[] = [{ offset: 0, scale: 0.5 }, { opacity: 1, translate: '10px 0' }, { scale: 1 }];
    expect(keyframeColumns(kf)).toEqual(['opacity', 'translate', 'scale']);
    expect(keyframeColumns([{ offset: 0 }, {}])).toEqual([]);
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

  it('refuses an offset outside 0..1 or out of order', () => {
    const kf: Keyframe[] = [{ offset: 0.2 }, {}, { offset: 0.6 }];
    expect(() => checkOffset(kf, 1, 0.1)).toThrow(PresetEditError);
    expect(() => checkOffset(kf, 1, 0.7)).toThrow(/between 0.2 and 0.6/);
    expect(() => checkOffset([{}, {}], 1, 1.5)).toThrow(/between 0 and 1/);
    expect(() => checkOffset([{}, {}], 0, -0.1)).toThrow(PresetEditError);
    expect(() => checkOffset([{}, {}], 0, Number.NaN)).toThrow(PresetEditError);
  });
});
