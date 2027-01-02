// Element addresses (canvas drill-down into elements without an id): which element an op edits,
// and talk.edit's `assigned` on the wire. (CanvasObject.describe is covered in inspector.test.ts.)
import { describe, expect, it } from 'vitest';
import { editOpElementId, editOpSchema, editOpTitle, editResultSchema, styleArgsPx } from '../src/edit-protocol.ts';

describe('addresses', () => {
  it('element ops name their element', () => {
    expect(editOpElementId({ op: 'setText', args: { id: 'g1>div.t', html: 'x' } })).toBe('g1>div.t');
    expect(editOpElementId({ op: 'setStyle', args: { id: 'a', style: styleArgsPx({ left: 1, top: 2 }) } })).toBe('a');
    expect(editOpElementId({ op: 'setSvgAttrs', args: { id: 'need1>svg>rect:2', attrs: { x: 20, y: 7.5 } } })).toBe('need1>svg>rect:2');
    expect(editOpElementId({ op: 'setHold', args: { ref: 'line.title', hold: 2 } })).toBeUndefined();
  });

  it('decodes assigned', () => {
    const r = editResultSchema.parse(JSON.parse('{"inverse":{"patches":[],"digests":{}},"changed":["scenes/c4.html"],"ok":true,"diagnostics":[],"assigned":"g1-t"}'));
    expect(r.assigned).toBe('g1-t');
    const plain = editResultSchema.parse(JSON.parse('{"inverse":{"patches":[],"digests":{}},"changed":[],"ok":true,"diagnostics":[]}'));
    expect(plain.assigned).toBeUndefined();
  });

  it('setSvgAttrs keeps explicit nulls and names its undo', () => {
    const op = editOpSchema.parse({ op: 'setSvgAttrs', args: { id: 'nl1', attrs: { stroke: '#d93b2b', 'stroke-width': 4, fill: null } } });
    expect(JSON.stringify(op)).toContain('"fill":null');
    expect(() => editOpSchema.parse({ op: 'setSvgAttrs', args: { id: 'nl1', attrs: { x: true } } })).toThrow();
    expect(() => editOpSchema.parse({ op: 'setSvgAttrs', args: { id: 'nl1', attrs: {} } })).toThrow();
    const title = (attrs: Record<string, number | string | null>) => editOpTitle({ op: 'setSvgAttrs', args: { id: 'r', attrs } });
    expect([title({ x: 1, y: 2 }), title({ width: 3, x: 1 }), title({ stroke: '#000' })]).toEqual(['Move', 'Resize', 'Edit Shape']);
  });
});
