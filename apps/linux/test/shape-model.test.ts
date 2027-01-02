// The Shape inspector's paint model: what the inspector shows for an SVG part, and the
// setSvgAttrs op a Fill, Stroke, width, dash or cap change sends (applied here by core's
// setSvgAttrs, so paint precedence is checked on the written source).
import { describe, expect, it } from 'vitest';
import type { CanvasSvgInfo } from '@sage/app-core/inspector-canvas';
import { setSvgAttrs } from '../../../packages/core/src/edit-svg.ts';
import { applyPatches } from '../../../packages/core/src/patch.ts';
import { THEME_TOKENS } from '../src/renderer/src/thumbs/inspector-model.ts';
import {
  dashChange, geometryOp, geometryRows, mergeTranslate, parseDash, shapePaint, shapePaintOp, wellPick,
} from '../src/renderer/src/thumbs/shape-model.ts';

const SCENE = '<svg id="lines"><path id="nl1" d="M 905 500 L 650 420"/><rect id="r1" x="0" y="0" width="9" height="9" fill="#fff"/></svg>';

/** The scene after the op for `change` on `id`, as core's setSvgAttrs writes it. */
function written(id: string, change: Parameters<typeof shapePaintOp>[1]): string {
  const op = shapePaintOp(id, change);
  return applyPatches(SCENE, setSvgAttrs({ path: 'scenes/s.html', text: SCENE }, op.args.id, op.args.attrs).patches);
}

const svg = (over: Partial<CanvasSvgInfo> = {}): CanvasSvgInfo => ({
  kind: 'path', attrs: {}, truncated: false, axisAligned: true, textEditable: false, connector: null,
  paint: { fill: '#000000', stroke: '#d93b2b', strokeWidth: 4, dash: 'none', cap: 'butt' },
  ...over,
});

describe('shape paint', () => {
  it('hex gives an attribute', () => {
    // Act
    const op = shapePaintOp('nl1', { stroke: '#d93b2b', width: 3 });

    // Assert
    expect(op).toStrictEqual({ op: 'setSvgAttrs', args: { id: 'nl1', attrs: { stroke: '#d93b2b', 'stroke-width': 3 } } });
    expect(written('nl1', { stroke: '#d93b2b' })).toContain('<path id="nl1" d="M 905 500 L 650 420" stroke="#d93b2b"/>');
  });

  it('var gives inline style, and the inspector reads the token back', () => {
    // Arrange
    const a1 = THEME_TOKENS.find((t) => t.name === '--a1')!;

    // Act
    const out = written('nl1', { stroke: a1.value });

    // Assert
    expect(out).toContain('<path id="nl1" d="M 905 500 L 650 420" style="stroke:var(--a1)"/>');
    expect(shapePaint(svg({ attrs: { style: 'stroke: var(--a1); opacity: 1' } })).stroke).toBe('var(--a1)');
    expect(shapePaint(svg({ attrs: { style: 'stroke: var(--nope)' } })).stroke).toBe('#d93b2b');
  });

  it('None writes fill="none" and reads back as none', () => {
    // Act
    const out = written('r1', { fill: 'none' });

    // Assert
    expect(out).toContain('<rect id="r1" x="0" y="0" width="9" height="9" fill="none"/>');
    expect(shapePaint(svg({ paint: { ...svg().paint, fill: 'none' } })).fill).toBe('none');
  });

  it('dash: a list is normalised, blank is none, and text that is not a list is refused', () => {
    // Assert
    expect(parseDash('4, 2')).toBe('4 2');
    expect(parseDash(' 6px 3px ')).toBe('6 3');
    expect(parseDash('')).toBe('none');
    expect(parseDash('None')).toBe('none');
    expect(parseDash('4 abc')).toBeUndefined();
    expect(parseDash('-1 2')).toBeUndefined();
    expect(shapePaint(svg({ paint: { ...svg().paint, dash: '4px, 2px' } })).dash).toBe('4 2');
    expect(written('nl1', { dash: parseDash('4, 2')!, cap: 'round' })).toContain('stroke-dasharray="4 2" stroke-linecap="round"');
  });

  it('dash: keeps the digits as typed, refuses a non-finite number, and skips an equal list', () => {
    expect(parseDash('1.1111111111111111111')).toBe('1.1111111111111111111');
    expect(parseDash('1'.repeat(400))).toBeUndefined();
    expect(dashChange('4,2', '4 2')).toBeUndefined();
    expect(dashChange('4 abc', '4 2')).toBeUndefined();
    expect(dashChange('6 3', '4 2')).toBe('6 3');
  });

  it('the last inline declaration wins, as in CSS', () => {
    expect(shapePaint(svg({ attrs: { style: 'stroke:var(--a1);stroke:var(--a2)' } })).stroke).toBe('var(--a2)');
  });

  it('the colour well sends black from a token or none, and nothing for the same hex', () => {
    expect(wellPick('#000000', 'var(--a1)')).toBe('#000000');
    expect(wellPick('#000000', 'none')).toBe('#000000');
    expect(wellPick('#ff0000', '#FF0000')).toBeUndefined();
  });

  it('an unknown cap reads as butt', () => {
    expect(shapePaint(svg({ paint: { ...svg().paint, cap: 'weird' } })).cap).toBe('butt');
  });
});

describe('shape geometry', () => {
  const rows = (kind: string, attrs: Record<string, string>) =>
    geometryRows(svg({ kind, attrs })).rows.map((r) => [r.label, r.value]);

  it('maps each kind to its geometry attributes', () => {
    // Assert
    expect(rows('rect', { x: '10', y: '20px', width: '30', height: '40' })).toStrictEqual([['X', 10], ['Y', 20], ['W', 30], ['H', 40]]);
    expect(rows('circle', { cx: '5', cy: '6', r: '7' })).toStrictEqual([['X', 5], ['Y', 6], ['R', 7]]);
    expect(rows('ellipse', { cx: '5', cy: '6', rx: '7', ry: '8' })).toStrictEqual([['X', 5], ['Y', 6], ['RX', 7], ['RY', 8]]);
    expect(rows('line', { x1: '1', y1: '2', x2: '3', y2: '4' })).toStrictEqual([['X1', 1], ['Y1', 2], ['X2', 3], ['Y2', 4]]);
    expect(rows('text', { x: '1 2 3' })).toStrictEqual([['X', '1 2 3'], ['Y', 0]]);
    expect(rows('path', { transform: 'translate(12, -3) scale(2)' })).toStrictEqual([['X', 12], ['Y', -3]]);
    expect(rows('g', {})).toStrictEqual([['X', 0], ['Y', 0]]);
    expect(rows('other', { x: '1' })).toStrictEqual([]);
    expect(rows('rect', { width: '50%' })[2]).toStrictEqual(['W', '50%']);
  });

  it('a row change sends only its attribute, and a negative size is refused', () => {
    // Arrange
    const rect = svg({ kind: 'rect', attrs: { x: '0', y: '0', width: '9', height: '9' } });

    // Act and assert
    expect(geometryOp('r1', rect, 'x', 4)).toStrictEqual({ op: 'setSvgAttrs', args: { id: 'r1', attrs: { x: 4 } } });
    expect(geometryOp('r1', rect, 'width', -1)).toBeUndefined();
    expect(geometryOp('r1', svg({ kind: 'circle' }), 'r', 0)).toStrictEqual({ op: 'setSvgAttrs', args: { id: 'r1', attrs: { r: 0 } } });
  });

  it('merges a path move into its leading translate, keeping the rest of the list', () => {
    // Assert
    expect(mergeTranslate(undefined, 5, 6)).toBe('translate(5 6)');
    expect(mergeTranslate('translate(1,2) scale(2)', 5, 2)).toBe('translate(5 2) scale(2)');
    expect(mergeTranslate('translate(7)', 7, 3)).toBe('translate(7 3)');
    expect(mergeTranslate('scale(2)', 5, 6)).toBe('translate(5 6) scale(2)');
    const path = svg({ attrs: { transform: 'translate(1 2)' } });
    expect(geometryOp('nl1', path, 'tx', 8)).toStrictEqual({ op: 'setSvgAttrs', args: { id: 'nl1', attrs: { transform: 'translate(8 2)' } } });
    const op = geometryOp('nl1', svg(), 'ty', 4)!;
    const out = applyPatches(SCENE, setSvgAttrs({ path: 'scenes/s.html', text: SCENE }, op.args.id, op.args.attrs).patches);
    expect(out).toContain('<path id="nl1" d="M 905 500 L 650 420" transform="translate(0 4)"/>');
  });

  it('refuses geometry on a rotated part, with a hint', () => {
    // Arrange
    const rotated = svg({ kind: 'rect', attrs: { x: '1', transform: 'rotate(30)' }, axisAligned: false });

    // Act
    const g = geometryRows(rotated);

    // Assert
    expect(g.disabled).toBe(true);
    expect(g.hint).toMatch(/rotat/i);
    expect(geometryOp('r1', rotated, 'x', 4)).toBeUndefined();
    expect(geometryRows(svg({ kind: 'rect' })).disabled).toBe(false);
  });

  it('refuses a move when a truncated part has no transform to merge into', () => {
    // Arrange
    const long = svg({ kind: 'path', attrs: { d: 'M 0 0' }, truncated: true });

    // Act
    const g = geometryRows(long);

    // Assert
    expect(g.disabled).toBe(true);
    expect(g.hint).toMatch(/transform/i);
    expect(geometryOp('p1', long, 'tx', 4)).toBeUndefined();
    expect(geometryOp('r1', svg({ kind: 'rect', truncated: true }), 'x', 4)).toStrictEqual({ op: 'setSvgAttrs', args: { id: 'r1', attrs: { x: 4 } } });
    expect(geometryRows(svg({ kind: 'rect', truncated: true })).disabled).toBe(false);
  });

  it('reads a compact translate with the SVG number grammar, keeping the other axis on a move', () => {
    // Assert
    expect(rows('path', { transform: 'translate(10-20)' })).toStrictEqual([['X', 10], ['Y', -20]]);
    expect(rows('path', { transform: 'translate(.5.5)' })).toStrictEqual([['X', 0.5], ['Y', 0.5]]);
    const compact = svg({ attrs: { transform: 'translate(10-20)' } });
    expect(geometryOp('p', compact, 'tx', 15)!.args.attrs).toStrictEqual({ transform: 'translate(15 -20)' });
    expect(geometryOp('p', svg({ attrs: { transform: 'translate(.5.5)' } }), 'tx', 1)!.args.attrs).toStrictEqual({ transform: 'translate(1 0.5)' });
  });

  it('refuses a move when the transform does not start with a readable translate', () => {
    for (const transform of ['matrix(1 0 0 1 10 20)', 'scale(2) translate(5 5)', 'translate(1e)']) {
      // Arrange
      const part = svg({ attrs: { transform } });

      // Act
      const g = geometryRows(part);

      // Assert
      expect(g.disabled).toBe(true);
      expect(g.hint).toMatch(/translate/i);
      expect(g.rows.every((r) => typeof r.value === 'string')).toBe(true);
      expect(geometryOp('p', part, 'tx', 5)).toBeUndefined();
    }
  });

  it('gives no rows for a kind named like an Object.prototype member', () => {
    // Assert
    for (const kind of ['constructor', '__proto__', 'toString']) expect(geometryRows(svg({ kind })).rows).toStrictEqual([]);
  });

  it('writes the translate with the precision core writes attributes', () => {
    // Assert
    expect(mergeTranslate(undefined, 0.1 + 0.2, 1 / 3)).toBe('translate(0.3 0.333)');
  });
});
