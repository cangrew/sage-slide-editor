// The Shape inspector's paint model: what the inspector shows for an SVG part, and the
// setSvgAttrs op a Fill, Stroke, width, dash or cap change sends (applied here by core's
// setSvgAttrs, so paint precedence is checked on the written source).
import { describe, expect, it } from 'vitest';
import { canvasObject, type CanvasSvgInfo } from '@sage/app-core/inspector-canvas';
import { setSvgAttrs } from '../../../packages/core/src/edit-svg.ts';
import { applyPatches } from '../../../packages/core/src/patch.ts';
import { THEME_TOKENS } from '../src/renderer/src/thumbs/inspector-model.ts';
import {
  dashChange, parseDash, shapePaint, shapePaintOp, shapeText, svgTextContentOp, svgTextHint, svgTextHtml, svgTextStyleOp,
  svgWeightOption, wellPick,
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

describe('shape text', () => {
  const TEXT = '<svg id="ring"><text id="lbl" x="5" y="40" font-size="8">patch</text></svg>';
  const textSvg = (over: Partial<CanvasSvgInfo> = {}): CanvasSvgInfo => svg({ kind: 'text', textEditable: true, text: 'patch', ...over });

  it('escaping: the Content field sends the characters, never markup', () => {
    expect(svgTextHtml('a<b & c>')).toBe('a&lt;b &amp; c&gt;');
    expect(svgTextHtml('<tspan>x</tspan>')).toBe('&lt;tspan&gt;x&lt;/tspan&gt;');
    expect(svgTextContentOp('lbl', 'fix <1>', 'patch')).toStrictEqual({ op: 'setText', args: { id: 'lbl', html: 'fix &lt;1&gt;' } });
    expect(svgTextContentOp('lbl', 'patch', 'patch')).toBeUndefined();
  });

  it('reads size, weight and anchor from the attributes, else from the computed text', () => {
    const o = canvasObject({ id: 'lbl', fontSize: 8, text: { bold: true, italic: false, underline: false, color: '#000000', align: 'left', family: 'x' } });
    expect(shapeText(o, textSvg())).toStrictEqual({ content: 'patch', size: 8, weight: 'bold', anchor: 'start' });
    expect(shapeText(o, textSvg({ attrs: { 'font-size': '12px', 'font-weight': '300', 'text-anchor': 'middle' } })))
      .toStrictEqual({ content: 'patch', size: 12, weight: '300', anchor: 'middle' });
    expect(shapeText(canvasObject({ id: 'lbl', fontSize: 8 }), textSvg({ attrs: { 'text-anchor': 'weird' }, text: undefined })))
      .toStrictEqual({ content: undefined, size: 8, weight: 'normal', anchor: 'start' });
  });

  it('an inherited or styled anchor reads from the computed anchor; the own attribute wins', () => {
    const o = canvasObject({ id: 'p', fontSize: 8 });
    expect(shapeText(o, textSvg({ kind: 'tspan', anchor: 'middle' })).anchor).toBe('middle');
    expect(shapeText(o, textSvg({ attrs: { 'text-anchor': 'end' }, anchor: 'middle' })).anchor).toBe('end');
  });

  it('a relative or non-px font-size reads as the computed px size', () => {
    const o = canvasObject({ id: 'lbl', fontSize: 24 });
    expect(shapeText(o, textSvg({ attrs: { 'font-size': '1.5em' } })).size).toBe(24);
    expect(shapeText(o, textSvg({ attrs: { 'font-size': '50%' } })).size).toBe(24);
    expect(shapeText(o, textSvg({ attrs: { 'font-size': '.5' } })).size).toBe(0.5);
  });

  it('a weight the Weight row only approximates lets a click on its option write it', () => {
    expect(svgWeightOption('300')).toStrictEqual({ on: 'normal', exact: false });
    expect(svgWeightOption('700')).toStrictEqual({ on: 'bold', exact: false });
    expect(svgWeightOption('bold')).toStrictEqual({ on: 'bold', exact: true });
    expect(svgWeightOption('normal')).toStrictEqual({ on: 'normal', exact: true });
  });

  it('the no-Content hint says tspan parts only for a text that holds them', () => {
    expect(svgTextHint(textSvg({ textEditable: false, text: undefined }))).toMatch(/tspan parts/);
    expect(svgTextHint(textSvg({ text: undefined }))).toBe('This text is too long to retype here.');
  });

  it('anchor and size ops: one setSvgAttrs each, written by core', () => {
    const op = svgTextStyleOp('lbl', { anchor: 'middle', size: 12 });
    expect(op).toStrictEqual({ op: 'setSvgAttrs', args: { id: 'lbl', attrs: { 'text-anchor': 'middle', 'font-size': 12 } } });
    expect(svgTextStyleOp('lbl', { weight: 'bold' }).args.attrs).toStrictEqual({ 'font-weight': 'bold' });
    const out = applyPatches(TEXT, setSvgAttrs({ path: 'scenes/s.html', text: TEXT }, op.args.id, op.args.attrs).patches);
    expect(out).toBe('<svg id="ring"><text id="lbl" x="5" y="40" font-size="12" text-anchor="middle">patch</text></svg>');
  });
});
