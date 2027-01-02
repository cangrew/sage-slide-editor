import { describe, expect, it } from 'vitest';
import type { CanvasObject } from '@sage/app-core/inspector-canvas';
import { rotationValue, showRotation } from '../src/renderer/src/thumbs/inspector-model.ts';

const box: CanvasObject = {
  id: 'need3', tag: 'div', left: 10, top: 20, width: 100, height: 50, fontSize: 16,
  movable: true, editable: false, rotate: 0, rotatable: true,
};

describe('rotationValue', () => {
  it('parses typed degrees, with or without a unit', () => {
    expect(rotationValue('30')).toBe(30);
    expect(rotationValue(' -12.5 ')).toBe(-12.5);
    expect(rotationValue('45deg')).toBe(45);
    expect(rotationValue('90°')).toBe(90);
    expect(rotationValue(15)).toBe(15);
  });

  it('refuses what is not a number', () => {
    expect(rotationValue('')).toBeUndefined();
    expect(rotationValue('abc')).toBeUndefined();
    expect(rotationValue(Number.NaN)).toBeUndefined();
  });

  it('clamps to -360..360 and rounds to hundredths', () => {
    expect(rotationValue(400)).toBe(360);
    expect(rotationValue('-1000')).toBe(-360);
    expect(rotationValue(12.3456)).toBe(12.35);
  });

  it('maps 0 to null, clearing the key', () => {
    expect(rotationValue(0)).toBeNull();
    expect(rotationValue('-0')).toBeNull();
    expect(rotationValue(0.001)).toBeNull();
  });
});

describe('showRotation', () => {
  it('shows the field for a rotatable box', () => {
    expect(showRotation(box)).toBe(true);
  });

  it('shows it for an object that turns but does not move (an outermost positioned svg)', () => {
    expect(showRotation({ ...box, id: 'fig', tag: 'svg', movable: false, rotatable: true })).toBe(true);
  });

  it('hides it when the canvas says the object is not rotatable (x-arrow, SVG part, drawing scope, node mode)', () => {
    expect(showRotation({ ...box, id: 'arrow1', tag: 'svg', rotatable: false })).toBe(false);
    expect(showRotation({ ...box, id: 'chart>3', tag: 'path', rotatable: false })).toBe(false);
  });

  it('hides it when rotatable is absent (outside build mode)', () => {
    const { rotatable: _r, ...plain } = box;
    expect(showRotation(plain)).toBe(false);
    expect(showRotation(undefined)).toBe(false);
  });
});
