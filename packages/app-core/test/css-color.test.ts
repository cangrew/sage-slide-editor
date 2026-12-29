import { describe, expect, it } from 'vitest';
import { CSSColor } from '../src/css-color.ts';

const css = (s: string) => CSSColor.parse(s)?.css;

describe('CSSColor', () => {
  it('parses and formats hex colors', () => {
    expect(css('#fff')).toBe('#ffffff');
    expect(css('#0A84FF')).toBe('#0a84ff');
    expect(css('  #0A84FF ')).toBe('#0a84ff');
    expect(css('#f008')).toBe('rgba(255, 0, 0, 0.533)');
    expect(css('#00000080')).toBe('rgba(0, 0, 0, 0.502)');
    expect(css('#12')).toBeUndefined();
    expect(css('#12345')).toBeUndefined();
    expect(css('#ggg')).toBeUndefined();
  });

  it('parses rgb() and rgba() in both syntaxes', () => {
    expect(css('rgba(0, 0, 0, 0.12)')).toBe('rgba(0, 0, 0, 0.12)');
    expect(css('rgb(255 128 0 / 50%)')).toBe('rgba(255, 128, 0, 0.5)');
    expect(css('rgb(10, 20, 30)')).toBe('#0a141e');
    expect(css('rgb(100%, 0%, 50%)')).toBe('#ff0080');
    expect(css('rgb(300, -5, 0)')).toBe('#ff0000');
    expect(css('rgba(0, 0, 0, 0)')).toBe('rgba(0, 0, 0, 0)');
    expect(css('rgba(0, 0, 0, 1)')).toBe('#000000');
    expect(css('rgb(1, 2)')).toBeUndefined();
    expect(css('rgb(1, 2, x)')).toBeUndefined();
    expect(css('rgb(1, 2, 3, y)')).toBeUndefined();
    expect(css('rgb(1, 2, 3')).toBeUndefined();
    expect(css('rgb 1 2 3')).toBeUndefined();
  });

  it('knows a few names and rejects other functions', () => {
    expect(css('black')).toBe('#000000');
    expect(css('White')).toBe('#ffffff');
    expect(css('transparent')).toBe('rgba(0, 0, 0, 0)');
    expect(css('color-mix(in srgb, red, blue)')).toBeUndefined();
    expect(css('hotpink')).toBeUndefined();
  });

  it('clamps out-of-range and non-finite channels', () => {
    const c = new CSSColor(2, -1, Number.NaN, 5);
    expect([c.red, c.green, c.blue, c.alpha]).toEqual([1, 0, 0, 1]);
  });

  it('computes luminance and contrast', () => {
    const black = CSSColor.parse('#000')!;
    const white = CSSColor.parse('#fff')!;
    expect(Math.abs(CSSColor.contrast(black, white) - 21)).toBeLessThan(0.01);
    expect(CSSColor.contrast(white, white)).toBeCloseTo(1, 6);
    expect(CSSColor.parse('#808080')!.luminance).toBeCloseTo(0.2159, 3);
    expect(CSSColor.parse('#010101')!.luminance).toBeLessThan(0.001);
  });
});
