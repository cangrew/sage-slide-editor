import { describe, expect, it } from 'vitest';
import { numOrText } from '../src/renderer/src/animations/editor-model.ts';

describe('preset editor time field', () => {
  it('turns text into a number only when it round-trips exactly', () => {
    expect(numOrText('0.5')).toBe(0.5);
    expect(numOrText(' 2 ')).toBe(2);
    expect(numOrText('1.')).toBe('1.');
    expect(numOrText('1.50')).toBe('1.50');
    expect(numOrText('')).toBe('');
    expect(numOrText('dur')).toBe('dur');
  });

  it('keeps Infinity and NaN as expression text, so presets.expand reports them as typed', () => {
    for (const t of ['Infinity', '-Infinity', 'NaN']) expect(numOrText(t)).toBe(t);
  });
});
