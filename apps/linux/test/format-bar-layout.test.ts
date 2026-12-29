import { describe, expect, it } from 'vitest';
import { placeBar, stepFontSize } from '../src/renderer/src/canvas/format-bar-layout.ts';

describe('placeBar', () => {
  const bar = { w: 300, h: 34 }, area = { w: 1000, h: 600 };
  it('centres above the object', () => {
    expect(placeBar({ x: 400, y: 200, w: 200, h: 50 }, bar, area)).toEqual({ x: 350, y: 156 });
  });
  it('keeps inside the canvas horizontally', () => {
    expect(placeBar({ x: 0, y: 200, w: 40, h: 50 }, bar, area).x).toBe(10);
    expect(placeBar({ x: 960, y: 200, w: 40, h: 50 }, bar, area).x).toBe(690);
  });
  it('goes below when there is no room above, and over the top edge when neither fits', () => {
    expect(placeBar({ x: 400, y: 20, w: 200, h: 50 }, bar, area).y).toBe(80);
    expect(placeBar({ x: 400, y: 20, w: 200, h: 560 }, bar, area).y).toBe(30);
  });
});

describe('stepFontSize', () => {
  it.each([[29, true, 30], [30, true, 32], [39, true, 40], [40, true, 44], [41, true, 44], [44, false, 40], [40, false, 38], [31, false, 30], [2, false, 1]])(
    '%i %s -> %i', (size, up, want) => expect(stepFontSize(size, up)).toBe(want));
});
