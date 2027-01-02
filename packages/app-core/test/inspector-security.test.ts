// Adversarial canvas messages (C4.12): the canvas page runs talk JS, so an svg message or a select's
// svg info block that is oversized or malformed is dropped before it can become an edit.
import { describe, expect, it } from 'vitest';
import { MAX_ATTRS, MAX_VALUE } from '../../core/src/edit-svg.ts';
import { canvasMessageEditOp, canvasObject, parseCanvasMessage } from '../src/inspector.ts';
import { SVG_MAX_ATTRS, SVG_MAX_VALUE } from '../src/inspector-canvas.ts';

const wide = (n: number, v: unknown) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`data-a${i}`, v]));

describe('svg messages from the canvas page', () => {
  const msg = { type: 'svg', id: 'dia>svg>rect', attrs: { x: 1 } };

  it("bounds attrs and values as core's ops do", () => {
    expect([SVG_MAX_ATTRS, SVG_MAX_VALUE]).toEqual([MAX_ATTRS, MAX_VALUE]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['33 attributes', { attrs: wide(33, 1) }],
    ['a million attributes', { attrs: wide(1_000_000, 1) }],
    ['a value over 4096 characters', { attrs: { d: 'M'.repeat(4097) } }],
    ['a name over 64 characters', { attrs: { ['n'.repeat(65)]: 1 } }],
    ['an id over 1024 characters', { id: 'i'.repeat(1025) }],
    ['an empty id', { id: '' }],
    ['a numeric id', { id: 7 }],
    ['no attributes', { attrs: {} }],
    ['attrs as an array', { attrs: [['x', 1]] }],
    ['attrs as a string', { attrs: 'x="1" onload="x()"' }],
    ['attrs missing', { attrs: undefined }],
    ['an object value', { attrs: { x: { valueOf: 1 } } }],
    ['an array value', { attrs: { x: [1] } }],
    ['a boolean value', { attrs: { x: false } }],
    ['an infinite value', { attrs: { x: -Infinity } }],
    ['a prototype-named object value', { attrs: JSON.parse('{"__proto__": {"polluted": 1}}') }],
    ['a prototype-named string beside a real one', { attrs: JSON.parse('{"__proto__": "1", "x": 1}') }],
  ])('drops %s', (_name, bad) => {
    expect(parseCanvasMessage({ ...msg, ...bad })).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('passes a bounded message on to setSvgAttrs, which checks names and values again', () => {
    const edge = { ...msg, id: 'i'.repeat(1024), attrs: { ...wide(31, 'x'), onclick: 'v'.repeat(4096) } };
    const parsed = parseCanvasMessage(edge);
    expect(parsed).toStrictEqual(edge);
    expect(canvasMessageEditOp(parsed!)).toStrictEqual({ op: 'setSvgAttrs', args: { id: edge.id, attrs: edge.attrs } });
  });

  it.each([null, undefined, 'svg', 42, [], { kind: 'canvas' }])('drops the body %j', (body) => {
    expect(parseCanvasMessage(body)).toBeUndefined();
  });
});

describe('select svg info blocks from the canvas page', () => {
  const select = { type: 'select', id: 'dia>svg>rect', tag: 'rect', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: false, editable: false };
  const svg = {
    kind: 'rect', attrs: { x: '0' }, paint: { fill: '#000', stroke: 'none', strokeWidth: 1, dash: 'none', cap: 'butt' },
    truncated: false, axisAligned: true, textEditable: false, connector: null,
  };
  const base = canvasObject({ id: select.id, tag: 'rect', width: 10, height: 10, movable: false });

  it.each<[string, unknown]>([
    ['33 attributes', { ...svg, attrs: wide(33, 'x') }],
    ['a million attributes', { ...svg, attrs: wide(1_000_000, 'x') }],
    ['a value over 4096 characters', { ...svg, attrs: { d: 'M'.repeat(4097) } }],
    ['a number attribute value', { ...svg, attrs: { x: 0 } }],
    ['an object attribute value', { ...svg, attrs: { x: { toString: 'x' } } }],
    ['a prototype-named object value', { ...svg, attrs: JSON.parse('{"__proto__": {"polluted": 1}}') }],
    ['a kind over 32 characters', { ...svg, kind: 'script'.repeat(6) }],
    ['a paint over 256 characters', { ...svg, paint: { ...svg.paint, stroke: 'url(#a)'.repeat(40) } }],
    ['no paint', { ...svg, paint: undefined }],
    ['a connector object', { ...svg, connector: { from: 'a' } }],
    ['a string textEditable', { ...svg, textEditable: 'true' }],
    ['an array block', [svg]],
    ['a number block', 1],
  ])('drops an svg block with %s and keeps the selection', (_name, bad) => {
    expect(parseCanvasMessage({ ...select, svg: bad })).toStrictEqual({ type: 'select', object: base });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('keeps a block at the bounds', () => {
    const edge = { ...svg, kind: 'k'.repeat(32), attrs: { ...wide(31, 'x'), d: 'M'.repeat(4096) }, paint: { ...svg.paint, fill: 'f'.repeat(256) } };
    expect(parseCanvasMessage({ ...select, svg: edge })).toStrictEqual({ type: 'select', object: { ...base, svg: edge } });
  });
});
