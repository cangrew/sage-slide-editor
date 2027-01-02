import { describe, expect, it } from 'vitest';
import { boxAttrs, shapeTemplate, type ShapeKind } from '../src/svg-shapes.ts';

const box = { x: 10, y: 20, width: 100, height: 40 };
const paint = { fill: '#ffeedd', stroke: 'var(--ink)', strokeWidth: 3 };

describe('shapeTemplate', () => {
  it('writes the attrs of each kind, with paint copied from the neighbour', () => {
    expect(shapeTemplate('rect', { id: 'r1', box, paint })).toEqual({
      tag: 'rect',
      attrs: { id: 'r1', x: 10, y: 20, width: 100, height: 40, fill: '#ffeedd', 'stroke-width': 3, 'data-made': 'app' },
      style: { stroke: 'var(--ink)' },
    });
    expect(shapeTemplate('roundRect', { id: 'r2', box, paint }).attrs).toMatchObject({ x: 10, width: 100, rx: 6, ry: 6 });
    expect(shapeTemplate('ellipse', { id: 'e1', box, paint })).toEqual({
      tag: 'ellipse',
      attrs: { id: 'e1', cx: 60, cy: 40, rx: 50, ry: 20, fill: '#ffeedd', 'stroke-width': 3, 'data-made': 'app' },
      style: { stroke: 'var(--ink)' },
    });
    expect(shapeTemplate('line', { id: 'l1', box, paint })).toEqual({
      tag: 'line',
      attrs: { id: 'l1', x1: 10, y1: 20, x2: 110, y2: 60, fill: 'none', 'stroke-width': 3, 'stroke-linecap': 'round', 'data-made': 'app' },
      style: { stroke: 'var(--ink)' },
    });
    const arrow = shapeTemplate('arrow', { id: 'a1', box: { x: 0, y: 0, width: 100, height: 0 }, paint });
    expect(arrow.tag).toBe('path');
    expect(arrow.attrs).toMatchObject({ fill: 'none', 'stroke-linejoin': 'round' });
    expect(arrow.style).toEqual({ stroke: 'var(--ink)' });
    expect(shapeTemplate('text', { id: 't1', box, paint })).toEqual({
      tag: 'text',
      attrs: { id: 't1', x: 60, y: 45.6, 'font-size': 16, 'text-anchor': 'middle', fill: '#ffeedd', 'data-made': 'app' },
      text: 'Text',
    });
  });

  it('falls back to currentColor and drops paint the allowlist would refuse', () => {
    const odd = { fill: 'url(#g)', stroke: 'hsl(0 0% 0%)', strokeWidth: '10%' };
    expect(shapeTemplate('rect', { id: 'r', box, paint: odd }).attrs).toMatchObject({ fill: 'none', stroke: 'currentColor', 'stroke-width': 2 });
    expect(shapeTemplate('line', { id: 'l', box, paint: { fill: '#123456', stroke: 'none' } }).attrs.stroke).toBe('#123456');
    expect(shapeTemplate('text', { id: 't', box, paint: { fill: 'none', stroke: '#abcdef' } }).attrs.fill).toBe('#abcdef');
    expect(shapeTemplate('text', { id: 't', box }).attrs.fill).toBe('currentColor');
    expect(shapeTemplate('rect', { id: 'r', box, paint: { fill: 'rgb(1, 2, 300)' } }).attrs.fill).toBe('none');
  });

  it('puts var() paint in inline style and hex paint in attributes', () => {
    const tokens = { fill: 'var(--bg)', stroke: 'var(--ink)' };
    const rect = shapeTemplate('rect', { id: 'r', box, paint: tokens });
    expect(rect.attrs).not.toHaveProperty('fill');
    expect(rect.attrs).not.toHaveProperty('stroke');
    expect(rect.style).toEqual({ fill: 'var(--bg)', stroke: 'var(--ink)' });
    expect(shapeTemplate('text', { id: 't', box, paint: tokens }).style).toEqual({ fill: 'var(--bg)' });
    expect(shapeTemplate('rect', { id: 'r', box, paint: { fill: '#fff' } })).not.toHaveProperty('style');
  });

  it('never makes a closed shape with neither fill nor stroke', () => {
    for (const fill of ['url(#g)', 'none']) {
      expect(shapeTemplate('ellipse', { id: 'e', box, paint: { fill, stroke: 'none' } }).attrs).toMatchObject({ fill: 'none', stroke: 'currentColor' });
    }
    expect(shapeTemplate('rect', { id: 'r', box, paint: { fill: '#fff', stroke: 'none' } }).attrs.stroke).toBe('none');
  });

  it('reads computed paint: widths as strings and rgb() colours', () => {
    const computed = { fill: 'rgb(255, 238, 221)', stroke: 'rgba(0, 0, 16, 1)', strokeWidth: '3px' };
    expect(shapeTemplate('rect', { id: 'r', box, paint: computed }).attrs).toMatchObject({ fill: '#ffeedd', stroke: '#000010', 'stroke-width': 3 });
    expect(shapeTemplate('line', { id: 'l', box, paint: { strokeWidth: '1.5' } }).attrs['stroke-width']).toBe(1.5);
    expect(shapeTemplate('line', { id: 'l', box, paint: { stroke: 'rgba(0, 0, 0, 0.5)' } }).attrs.stroke).toBe('currentColor');
  });

  it('points the arrow head at the end of the drag, whichever way it went', () => {
    const right = shapeTemplate('arrow', { id: 'a', box: { x: 0, y: 0, width: 100, height: 0 }, paint: { strokeWidth: 2 } });
    expect(right.attrs.d).toBe('M0 0L100 0M90 -5L100 0L90 5');
    const left = shapeTemplate('arrow', { id: 'a', box: { x: 100, y: 0, width: -100, height: 0 }, paint: { strokeWidth: 2 } });
    expect(left.attrs.d).toBe('M100 0L0 0M10 5L0 0L10 -5');
    const up = shapeTemplate('arrow', { id: 'a', box: { x: 0, y: 50, width: 0, height: -50 }, paint: { strokeWidth: 2 } });
    expect(up.attrs.d).toBe('M0 50L0 0M-5 10L0 0L5 10');
  });

  it('keeps a short arrow head inside its shaft', () => {
    const d = shapeTemplate('arrow', { id: 'a', box: { x: 0, y: 0, width: 8, height: 0 }, paint: { strokeWidth: 2 } }).attrs.d;
    expect(d).toBe('M0 0L8 0M4 -2L8 0L4 2');
  });

  it('writes made app by default and made claude when asked, and refuses anything else', () => {
    expect(shapeTemplate('rect', { id: 'r', box }).attrs['data-made']).toBe('app');
    expect(shapeTemplate('rect', { id: 'r', box, made: 'app' }).attrs['data-made']).toBe('app');
    expect(shapeTemplate('arrow', { id: 'a', box, made: 'claude' }).attrs['data-made']).toBe('claude');
    expect(() => shapeTemplate('rect', { id: 'r', box, made: 'someone' as 'app' })).toThrow(/made/);
  });

  it('refuses an unknown kind, a bad id and a non-finite box', () => {
    expect(() => shapeTemplate('star' as ShapeKind, { id: 'r', box })).toThrow(/kind/);
    expect(() => shapeTemplate('rect', { id: '1 bad', box })).toThrow(/id/);
    expect(() => shapeTemplate('rect', { id: 'r', box: { ...box, width: Number.NaN } })).toThrow(/box/);
  });

  it('refuses a box beyond the coordinate bound and ignores a huge stroke width', () => {
    expect(() => shapeTemplate('rect', { id: 'r', box: { x: 1e307, y: 0, width: 10, height: 10 } })).toThrow(/box/);
    expect(() => shapeTemplate('arrow', { id: 'a', box: { x: 1.7e308, y: 0, width: 1.7e308, height: 0 } })).toThrow(/box/);
    expect(shapeTemplate('line', { id: 'l', box, paint: { strokeWidth: 1e307 } }).attrs['stroke-width']).toBe(2);
    expect(shapeTemplate('line', { id: 'l', box, paint: { strokeWidth: '9'.repeat(307) } }).attrs['stroke-width']).toBe(2);
  });

  it('refuses text that is not a string or is too long, and a font size out of range', () => {
    expect(() => shapeTemplate('text', { id: 't', box, text: 42 as unknown as string })).toThrow(/text/);
    expect(() => shapeTemplate('text', { id: 't', box, text: 'x'.repeat(10_001) })).toThrow(/text/);
    expect(() => shapeTemplate('text', { id: 't', box, fontSize: 1e6 })).toThrow(/font size/);
    expect(() => shapeTemplate('text', { id: 't', box, fontSize: 0 })).toThrow(/font size/);
  });

  it('takes the text content and a font size', () => {
    const t = shapeTemplate('text', { id: 't', box, text: 'Hello', fontSize: 20 });
    expect(t.text).toBe('Hello');
    expect(t.attrs).toMatchObject({ y: 47, 'font-size': 20 });
  });
});

describe('boxAttrs', () => {
  it('normalises a box dragged up and to the left for closed shapes', () => {
    const dragged = { x: 110, y: 60, width: -100, height: -40 };
    expect(boxAttrs('rect', dragged)).toEqual({ x: 10, y: 20, width: 100, height: 40 });
    expect(boxAttrs('ellipse', dragged)).toEqual({ cx: 60, cy: 40, rx: 50, ry: 20 });
    expect(boxAttrs('roundRect', { x: 0, y: 0, width: 200, height: 1000 })).toEqual({ x: 0, y: 0, width: 200, height: 1000, rx: 30, ry: 30 });
  });

  it('keeps the drag direction for a line and rounds to hundredths', () => {
    expect(boxAttrs('line', { x: 110, y: 60, width: -100.123, height: -40 })).toEqual({ x1: 110, y1: 60, x2: 9.88, y2: 20 });
  });
});
