// D9.1: hostile layout messages from the canvas page (which runs talk JS Claude wrote). Each is
// refused by parseCanvasMessage, so no edit op exists to send; the valid baseline still maps.
import { describe, expect, it } from 'vitest';
import { MAX_BATCH_OPS } from '../src/edit-protocol.ts';
import { MAX_CANVAS_ITEMS, canvasMessageEditOp, parseCanvasMessage } from '../src/inspector-canvas.ts';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `o${i}`);
const item = { id: 'need1', left: 10, top: 20 };
const BASE = {
  moveMany: [item, { id: 'need2', left: 30, top: 40 }],
  resizeMany: [{ ...item, width: 5, height: 6 }, { id: 'need2', left: 30, top: 40, width: 7, height: 8 }],
  rotateMany: [{ ...item, rotate: 90 }, { id: 'need2', left: 30, top: 40, rotate: null }],
} as const;
const HOSTILE = [NaN, Infinity, -Infinity, '10', null];

describe('hostile selection messages', () => {
  it('accepts the cap and refuses more ids, duplicates, addresses and non-strings', () => {
    expect(parseCanvasMessage({ type: 'selection', ids: ids(MAX_CANVAS_ITEMS) })).toBeDefined();
    for (const bad of [ids(MAX_CANVAS_ITEMS + 1), ['a', 'a'], ['a', 'card>div.t'], ['a', ''], ['a', 7], 'a']) {
      expect(parseCanvasMessage({ type: 'selection', ids: bad })).toBeUndefined();
    }
  });
});

describe.each(Object.keys(BASE) as (keyof typeof BASE)[])('hostile %s batches', (type) => {
  const items = BASE[type] as readonly Record<string, unknown>[];
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...items[0], id: `o${i}` }));

  it('maps the valid baseline to one batch', () => {
    expect(canvasMessageEditOp(parseCanvasMessage({ type, items })!)).toMatchObject({ op: 'batch', args: { ops: [{}, {}] } });
    expect(parseCanvasMessage({ type, items: many(MAX_BATCH_OPS) })).toBeDefined();
  });

  it('refuses oversized, empty, duplicate and addressed sets', () => {
    for (const bad of [many(MAX_BATCH_OPS + 1), many(MAX_CANVAS_ITEMS + 1), [], [items[0], items[0]], [{ ...items[0], id: 'card>div.t' }], 'x']) {
      expect(parseCanvasMessage({ type, items: bad })).toBeUndefined();
    }
  });

  it('refuses a non-finite or non-number field and an unknown position', () => {
    for (const key of Object.keys(items[0]!).filter((k) => k !== 'id' && k !== 'rotate')) {
      for (const v of HOSTILE) expect(parseCanvasMessage({ type, items: [{ ...items[0], [key]: v }] })).toBeUndefined();
    }
    expect(parseCanvasMessage({ type, items: [{ ...items[0], position: 'fixed' }] })).toBeUndefined();
  });
});

describe('hostile rotate messages', () => {
  it('refuses angles outside 360, non-finite or non-number, on either message', () => {
    expect(canvasMessageEditOp(parseCanvasMessage({ type: 'rotate', id: 'need1', rotate: 360 })!)).toMatchObject({ op: 'setStyle' });
    for (const rotate of [360.5, -361, ...HOSTILE.slice(0, 4), undefined]) {
      expect(parseCanvasMessage({ type: 'rotate', id: 'need1', rotate })).toBeUndefined();
      expect(parseCanvasMessage({ type: 'rotateMany', items: [{ ...item, rotate }] })).toBeUndefined();
    }
  });
});

describe('hostile place and tool messages', () => {
  const box = { left: 10, top: 20, width: 30, height: 40 };
  const ends = { x1: 0, y1: 0, x2: 100, y2: 50 };

  it('parses the valid baselines', () => {
    expect(parseCanvasMessage({ type: 'place', tool: 'box', root: 's1', box })).toStrictEqual({ type: 'place', tool: 'box', root: 's1', box });
    expect(parseCanvasMessage({ type: 'place', tool: 'arrow', root: 's1', ...ends })).toStrictEqual({ type: 'place', tool: 'arrow', root: 's1', ...ends });
    expect(parseCanvasMessage({ type: 'tool', tool: null })).toStrictEqual({ type: 'tool', tool: null });
  });

  it('refuses unknown tool kinds, a missing root and box or endpoints that are not finite', () => {
    for (const tool of ['line', 'script', 'BOX', '', 1, undefined]) {
      expect(parseCanvasMessage({ type: 'place', tool, root: 's1', box })).toBeUndefined();
      expect(parseCanvasMessage({ type: 'tool', tool })).toBeUndefined();
    }
    for (const root of ['', undefined, 7]) expect(parseCanvasMessage({ type: 'place', tool: 'box', root, box })).toBeUndefined();
    for (const key of Object.keys(box)) {
      for (const v of HOSTILE) expect(parseCanvasMessage({ type: 'place', tool: 'text', root: 's1', box: { ...box, [key]: v } })).toBeUndefined();
    }
    expect(parseCanvasMessage({ type: 'place', tool: 'box', root: 's1', box: { ...box, width: -1 } })).toBeUndefined();
    for (const key of Object.keys(ends)) {
      for (const v of HOSTILE) expect(parseCanvasMessage({ type: 'place', tool: 'arrow', root: 's1', ...ends, [key]: v })).toBeUndefined();
    }
    expect(parseCanvasMessage({ type: 'place', tool: 'arrow', root: 's1', box })).toBeUndefined();
  });
});
