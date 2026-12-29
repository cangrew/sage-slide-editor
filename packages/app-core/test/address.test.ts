// Element addresses (canvas drill-down into elements without an id): which element an op edits,
// and talk.edit's `assigned` on the wire. (CanvasObject.describe is covered in inspector.test.ts.)
import { describe, expect, it } from 'vitest';
import { editOpElementId, editResultSchema, styleArgsPx } from '../src/edit-protocol.ts';

describe('addresses', () => {
  it('element ops name their element', () => {
    expect(editOpElementId({ op: 'setText', args: { id: 'g1>div.t', html: 'x' } })).toBe('g1>div.t');
    expect(editOpElementId({ op: 'setStyle', args: { id: 'a', style: styleArgsPx({ left: 1, top: 2 }) } })).toBe('a');
    expect(editOpElementId({ op: 'setHold', args: { ref: 'line.title', hold: 2 } })).toBeUndefined();
  });

  it('decodes assigned', () => {
    const r = editResultSchema.parse(JSON.parse('{"inverse":{"patches":[],"digests":{}},"changed":["scenes/c4.html"],"ok":true,"diagnostics":[],"assigned":"g1-t"}'));
    expect(r.assigned).toBe('g1-t');
    const plain = editResultSchema.parse(JSON.parse('{"inverse":{"patches":[],"digests":{}},"changed":[],"ok":true,"diagnostics":[]}'));
    expect(plain.assigned).toBeUndefined();
  });
});
