import { describe, expect, it } from 'vitest';
import type { CanvasObject } from '@sage/app-core/inspector-canvas';
import { emptyEditing } from '../src/shared/state.ts';
import { normalizeRotation, rotationValue, showRotation } from '../src/renderer/src/thumbs/inspector-model.ts';

const box: CanvasObject = {
  id: 'need3', tag: 'div', left: 10, top: 20, width: 100, height: 50, fontSize: 16,
  movable: true, editable: false, rotate: 0, rotatable: true,
};

describe('rotationValue', () => {
  it('passes typed degrees through', () => {
    expect(rotationValue(30)).toBe(30);
    expect(rotationValue(-12.5)).toBe(-12.5);
  });

  it('refuses what is not a finite number', () => {
    expect(rotationValue(Number.NaN)).toBeUndefined();
    expect(rotationValue(Number.POSITIVE_INFINITY)).toBeUndefined();
  });

  it('clamps to -360..360 and rounds to hundredths', () => {
    expect(rotationValue(400)).toBe(360);
    expect(rotationValue(-1000)).toBe(-360);
    expect(rotationValue(12.3456)).toBe(12.35);
  });

  it('maps 0 to null, clearing the key', () => {
    expect(rotationValue(0)).toBeNull();
    expect(rotationValue(-0)).toBeNull();
    expect(rotationValue(0.001)).toBeNull();
  });
});

describe('normalizeRotation', () => {
  it('shows what is written, so a clamped or cleared no-op edit does not leave the typed text', () => {
    expect(normalizeRotation(720)).toBe(360);
    expect(normalizeRotation(0.001)).toBe(0);
    expect(normalizeRotation(30)).toBe(30);
  });
});

const sel = (o: CanvasObject | null) => ({ ...emptyEditing, selection: o });

describe('showRotation', () => {
  it('shows the field for a rotatable box', () => {
    expect(showRotation(sel(box))).toBe(true);
  });

  it('shows it for an object that turns but does not move (an outermost positioned svg)', () => {
    expect(showRotation(sel({ ...box, id: 'fig', tag: 'svg', movable: false, rotatable: true }))).toBe(true);
  });

  it('hides it when the canvas says the object is not rotatable (x-arrow, SVG part, drawing scope, node mode)', () => {
    expect(showRotation(sel({ ...box, id: 'arrow1', tag: 'svg', rotatable: false }))).toBe(false);
    expect(showRotation(sel({ ...box, id: 'chart>3', tag: 'path', rotatable: false }))).toBe(false);
  });

  it('hides it when rotatable is absent (outside build mode) or nothing is selected', () => {
    const { rotatable: _r, ...plain } = box;
    expect(showRotation(sel(plain))).toBe(false);
    expect(showRotation(sel(null))).toBe(false);
  });

  it('hides it for a multi-selection, which the handle refuses too', () => {
    const other = { ...box, id: 'need4' };
    expect(showRotation({ ...sel(box), multi: [box, other] })).toBe(false);
  });

  it('hides it while text is being typed in', () => {
    expect(showRotation({ ...sel(box), textEditing: 'need3' })).toBe(false);
  });
});
