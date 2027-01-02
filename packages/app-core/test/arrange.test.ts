import { describe, expect, it } from 'vitest';
import {
  align, type AlignEdge, type AlignTarget, arrangeItem, type ArrangeItem, arrangeOp, distribute, matchSize, styleAll, styleAllRefusal, unionMove, unionOf,
} from '../src/arrange.ts';
import { MAX_BATCH_OPS } from '../src/edit-protocol.ts';
import type { CanvasItem } from '../src/inspector-canvas.ts';

const STAGE = { width: 1920, height: 1080 };
/** An unrotated item at unit 1: its stage box is its CSS box. */
const at = (id: string, x: number, y: number, w: number, h: number, extra: Partial<ArrangeItem> = {}): ArrangeItem =>
  arrangeItem({ id, left: x, top: y, width: w, height: h, rect: { x, y, w, h }, ...extra });
const moved = (out: CanvasItem[]) => Object.fromEntries(out.map((i) => [i.id, [i.left, i.top]]));

// Union x 100..600, y 100..500; A centre (200, 150), B centre (550, 400).
const A = at('a', 100, 100, 200, 100), B = at('b', 500, 300, 100, 200);

describe('align', () => {
  const table: [AlignEdge, AlignTarget, Record<string, number[]>][] = [
    ['left', 'selection', { b: [100, 300] }], ['center', 'selection', { a: [250, 100], b: [300, 300] }],
    ['right', 'selection', { a: [400, 100] }], ['top', 'selection', { b: [500, 100] }],
    ['middle', 'selection', { a: [100, 250], b: [500, 200] }], ['bottom', 'selection', { a: [100, 400] }],
    ['left', 'slide', { a: [0, 100], b: [0, 300] }], ['center', 'slide', { a: [860, 100], b: [910, 300] }],
    ['right', 'slide', { a: [1720, 100], b: [1820, 300] }], ['top', 'slide', { a: [100, 0], b: [500, 0] }],
    ['middle', 'slide', { a: [100, 490], b: [500, 440] }], ['bottom', 'slide', { a: [100, 980], b: [500, 880] }],
  ];
  it.each(table)('%s to the %s', (edge, to, want) => {
    expect(moved(align([A, B], edge, to, STAGE))).toEqual(want);
  });

  it('skips unmovable items: they neither move nor count in the union', () => {
    const pinned = at('u', 0, 0, 50, 50, { movable: false });
    expect(moved(align([A, B, pinned], 'left', 'selection', STAGE))).toEqual({ b: [100, 300] });
  });

  it('leaves a fractional CSS value alone on the axis that does not move', () => {
    const frac = at('f', 10.5, 0, 100, 100), anchor = at('g', 300.5, 50, 100, 100);
    expect(align([frac, at('b', 300, 50, 100, 100)], 'top', 'selection', STAGE)).toEqual([{ id: 'b', left: 300, top: 0 }]);
    expect(align([frac, anchor], 'left', 'selection', STAGE)).toEqual([{ id: 'g', left: 11, top: 50 }]);
  });

  it('converts stage px through unit 0.5 and keeps position', () => {
    const half = arrangeItem({ id: 'h', left: 100, top: 40, width: 100, height: 100, rect: { x: 50, y: 20, w: 50, h: 50 }, unit: 0.5, position: 'relative' });
    expect(align([half], 'left', 'slide', STAGE)).toEqual([{ id: 'h', left: 0, top: 40, position: 'relative' }]);
    expect(align([half], 'right', 'slide', STAGE)).toEqual([{ id: 'h', left: 3840 - 100, top: 40, position: 'relative' }]);
  });

  it('aligns a rotated item by its axis-aligned bounding box', () => {
    // 200x100 at (100, 100) turned 90deg: its stage box is 100x200 at (150, 50).
    const turned = arrangeItem({ id: 'r', left: 100, top: 100, width: 200, height: 100, rect: { x: 150, y: 50, w: 100, h: 200 } });
    expect(moved(align([turned], 'left', 'slide', STAGE))).toEqual({ r: [-50, 100] });
    expect(moved(align([turned], 'center', 'slide', STAGE))).toEqual({ r: [860, 100] });
  });
});

describe('distribute', () => {
  it('spaces 3 items evenly between the outer two, in centre order', () => {
    const items = [at('c', 1000, 0, 200, 10), at('a', 0, 0, 100, 10), at('b', 300, 0, 100, 10)];
    expect(moved(distribute(items, 'horizontal'))).toEqual({ b: [500, 0] });
  });

  it('spaces 5 items evenly', () => {
    const items = [at('1', 0, 0, 100, 10), at('2', 150, 0, 50, 10), at('3', 600, 0, 100, 10), at('4', 700, 0, 50, 10), at('5', 1000, 0, 100, 10)];
    expect(moved(distribute(items, 'horizontal'))).toEqual({ 2: [275, 0], 3: [500, 0], 4: [775, 0] });
    const vertical = items.map((i) => at(i.id, 0, i.rect.x, 10, i.rect.w));
    expect(moved(distribute(vertical, 'vertical'))).toEqual({ 2: [0, 275], 3: [0, 500], 4: [0, 775] });
  });

  it('does nothing with fewer than 3 movable items', () => {
    expect(distribute([A, B], 'horizontal')).toEqual([]);
    expect(distribute([A, B, at('u', 900, 0, 10, 10, { movable: false })], 'horizontal')).toEqual([]);
    expect(arrangeOp([A, B], { kind: 'distribute', axis: 'horizontal' }, STAGE)).toBeUndefined();
  });
});

describe('matchSize, unionMove and arrangeOp', () => {
  it('matches the first movable item, in stage px', () => {
    const half = arrangeItem({ id: 'h', left: 0, top: 0, width: 50, height: 50, rect: { x: 0, y: 0, w: 25, h: 25 }, unit: 0.5 });
    expect(matchSize([A, B], 'width')).toEqual([{ id: 'b', left: 500, top: 300, width: 200, height: 200 }]);
    expect(matchSize([A, B], 'height')).toEqual([{ id: 'b', left: 500, top: 300, width: 100, height: 100 }]);
    expect(matchSize([A, B, half], 'size')).toEqual([
      { id: 'b', left: 500, top: 300, width: 200, height: 100 }, { id: 'h', left: 0, top: 0, width: 400, height: 200 }]);
  });
  it('moves the set so its union starts at x or y', () => {
    expect(moved(unionMove([A, B], { x: 0 }))).toEqual({ a: [0, 100], b: [400, 300] });
    expect(moved(unionMove([A, B], { y: 150 }))).toEqual({ a: [100, 150], b: [500, 350] });
    expect(unionMove([A, B], { x: 100, y: 100 })).toEqual([]);
  });

  it('gives one batch titled for the set, a plain setStyle for one, nothing for no change', () => {
    const op = arrangeOp([A, B], { kind: 'align', edge: 'left', to: 'slide' }, STAGE);
    expect(op).toEqual({ op: 'batch', args: { title: 'Align 2 Objects', ops: [
      { op: 'setStyle', args: { id: 'a', style: { left: 0, top: 100 } } }, { op: 'setStyle', args: { id: 'b', style: { left: 0, top: 300 } } },
    ] } });
    expect(arrangeOp([A, B], { kind: 'match', dimension: 'width' }, STAGE))
      .toEqual({ op: 'setStyle', args: { id: 'b', style: { left: 500, top: 300, width: 200, height: 200 } } });
    expect(arrangeOp([A, B], { kind: 'move', y: 100 }, STAGE)).toBeUndefined();
    const many = Array.from({ length: MAX_BATCH_OPS + 1 }, (_, n) => at(`m${n}`, 10, 10, 10, 10));
    expect(() => arrangeOp(many, { kind: 'move', x: 0 }, STAGE)).toThrow(/at most 200/);
  });
});

describe('untrusted input', () => {
  const styles = (op: unknown) => JSON.parse(JSON.stringify(op)) as unknown;
  it('skips a member with a non-finite number and refuses a non-finite move target', () => {
    const bad = at('n', 10, 10, 10, 10, { rect: { x: NaN, y: 0, w: 10, h: 10 } });
    expect(moved(align([bad, B], 'left', 'slide', STAGE))).toEqual({ b: [0, 300] });
    expect(JSON.stringify(styles(arrangeOp([bad, B], { kind: 'align', edge: 'left', to: 'slide' }, STAGE)))).not.toContain('null');
    expect(() => unionMove([B], { x: Infinity })).toThrow(/finite/);
    expect(() => arrangeOp([B], { kind: 'move', y: NaN }, STAGE)).toThrow(/finite/);
  });

  it('refuses addresses, duplicate ids and positions setStyle refuses', () => {
    const cmd = { kind: 'move', x: 0 } as const;
    expect(() => arrangeOp([at('g1>div.t', 10, 0, 5, 5), at('g1>div.t', 20, 0, 5, 5)], cmd, STAGE)).toThrow(/cannot/);
    expect(() => arrangeOp([at('a', 10, 0, 5, 5), at('a', 20, 0, 5, 5)], cmd, STAGE)).toThrow(/cannot/);
    expect(() => arrangeOp([at('a', 10, 0, 5, 5, { position: 'fixed' })], cmd, STAGE)).toThrow(/cannot/);
  });

  it('never matches a size below 1 CSS px', () => {
    const ref = arrangeItem({ id: 'r', left: 0, top: 0, width: 1, height: 1, rect: { x: 0, y: 0, w: 0.5, h: 0.5 }, unit: 0.5 });
    const big = arrangeItem({ id: 't', left: 0, top: 0, width: 5, height: 5, rect: { x: 0, y: 0, w: 10, h: 10 }, unit: 2 });
    expect(matchSize([ref, big], 'size')).toEqual([{ id: 't', left: 0, top: 0, width: 1, height: 1 }]);
  });
});

describe('unionOf', () => {
  it('is the union of the members arrange would change, skipping pinned and non-finite ones', () => {
    const pinned = at('p', 0, 0, 10, 10, { movable: false }), broken = at('n', Number.NaN, 0, 10, 10);
    expect(unionOf([A, B, pinned, broken])).toEqual({ x: 100, y: 100, w: 500, h: 400 });
    expect(unionOf([pinned, broken])).toBeUndefined();
  });
});

describe('styleAll', () => {
  const style = { background: 'var(--a1)' };

  it('styles one id with a plain setStyle', () => {
    expect(styleAll(['need1'], style)).toStrictEqual({ op: 'setStyle', args: { id: 'need1', style } });
  });

  it('styles several ids as one batch of setStyle by id only, titled like the one edit', () => {
    const op = styleAll(['need1', 'need2', 'need3'], style);
    expect(op).toStrictEqual({ op: 'batch', args: { title: 'Fill', ops: ['need1', 'need2', 'need3'].map((id) => ({ op: 'setStyle', args: { id, style } })) } });
  });

  it('has nothing to do without ids', () => {
    expect(styleAll([], style)).toBeUndefined();
  });

  it('refuses a set one batch cannot write: addresses, duplicates, or too many', () => {
    expect(() => styleAll(['a', 'g1>div.t'], style)).toThrow();
    expect(() => styleAll(['a', 'a'], style)).toThrow();
    expect(() => styleAll(Array.from({ length: MAX_BATCH_OPS + 1 }, (_, n) => `n${n}`), style)).toThrow();
  });

  it('names the refusal before any edit, so the inspector can say so up front', () => {
    expect(styleAllRefusal(['need1', 'need2'])).toBeUndefined();
    expect(styleAllRefusal(['g1>div.t'])).toBeUndefined();
    expect(styleAllRefusal(['a', 'g1>div.t'])).toMatch(/not addresses/);
    expect(styleAllRefusal(Array.from({ length: MAX_BATCH_OPS + 1 }, (_, n) => `n${n}`))).toMatch(/at most 200/);
  });
});
