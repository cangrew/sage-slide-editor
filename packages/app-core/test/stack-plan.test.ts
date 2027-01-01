import { describe, expect, it } from 'vitest';
import { editOpSchema } from '../src/edit-protocol.ts';
import { stackPlan, type StackSibling } from '../src/stack-plan.ts';

const auto = (id: string, positioned = true): StackSibling => ({ id, z: 'auto', positioned });
const at = (id: string, z: number): StackSibling => ({ id, z, positioned: true });
const stat = (id: string): StackSibling => auto(id, false);
const SCENE = 'scenes/dfb.html';

/** Every element child of #c4 in fixtures/issta26/scenes/dfb.html, in source order; all positioned. */
const C4: readonly StackSibling[] = [
  auto('c4-eye'), auto('c4-h'), at('bugchip', 1), at('needlines', 0),
  ...['need1', 'need2', 'need3', 'need4', 'need5', 'c4-fh', 'c4-gh', 'stations', 'fifty', 'c4-th', 'tp', 'tx1', 'tok',
    'tbad1', 'tbad2', 'c4-tc', 'c4-tc2', 'c4-mh', 'mp', 'mrep', 'mops', 'g46wrap'].map((id) => auto(id)),
];
const move = (id: string, index: number) => ({ ok: true, op: { op: 'reorderElement', args: { id, to: { index } } } });

const reorder = (id: string, index: number) => ({ op: 'reorderElement', args: { id, to: { index }, scene: SCENE } });
const z = (id: string, zIndex: number) => ({ op: 'setStyle', args: { id, style: { zIndex }, scene: SCENE } });
const batch = (...ops: object[]) => ({ op: 'batch', args: { title: 'Arrange', ops } });

describe('stackPlan', () => {
  it('plans a plain DOM move when every sibling is auto', () => {
    const sibs = [auto('a'), auto('b'), auto('c')];
    expect(stackPlan(sibs, 'a', 'front')).toStrictEqual({ ok: true, op: { op: 'reorderElement', args: { id: 'a', to: 'front' } } });
    expect(stackPlan(sibs, 'c', 'backward')).toStrictEqual({ ok: true, op: { op: 'reorderElement', args: { id: 'c', to: 'backward' } } });
    expect(stackPlan(sibs, 'b', { index: 0 })).toStrictEqual({ ok: true, op: { op: 'reorderElement', args: { id: 'b', to: { index: 0 } } } });
    expect(stackPlan(sibs, 'c', 'front').ok).toBe(false);
    expect(stackPlan([stat('a'), stat('b')], 'a', 'front')).toStrictEqual({ ok: true, op: { op: 'reorderElement', args: { id: 'a', to: 'front' } } });
  });

  it('restacks #bugchip in four directions and by index', () => {
    const plan = (to: Parameters<typeof stackPlan>[2]) => stackPlan(C4, 'bugchip', to, SCENE);
    expect(plan('front')).toMatchObject({ ok: false });
    expect(plan('forward')).toMatchObject({ ok: false });
    expect(plan('backward')).toStrictEqual({ ok: true, op: batch(z('bugchip', 0), reorder('bugchip', 24)) });
    expect(plan('back')).toStrictEqual({ ok: true, op: batch(z('bugchip', 0), reorder('bugchip', 0)) });
    expect(plan({ index: 3 })).toStrictEqual({ ok: true, op: batch(z('bugchip', 0), reorder('bugchip', 3)) });
    const backward = plan('backward');
    if (backward.ok) expect(() => editOpSchema.parse(backward.op)).not.toThrow();
  });

  it('restacks #needlines past #bugchip with a zIndex alone, and past an auto with a move alone', () => {
    expect(stackPlan(C4, 'needlines', 'front', SCENE)).toStrictEqual({ ok: true, op: z('needlines', 1) });
    expect(stackPlan(C4, 'needlines', 'forward', SCENE)).toStrictEqual({ ok: true, op: reorder('needlines', 4) });
    expect(stackPlan(C4, 'needlines', 'backward', SCENE)).toStrictEqual({ ok: true, op: reorder('needlines', 1) });
    expect(stackPlan(C4, 'needlines', { index: 25 }, SCENE)).toStrictEqual({ ok: true, op: z('needlines', 1) });
  });

  it('breaks ties by source order', () => {
    const sibs = [at('a', 2), at('b', 2), at('c', 2), at('d', 5)];
    expect(stackPlan(sibs, 'a', 'forward')).toStrictEqual({ ok: true, op: { op: 'reorderElement', args: { id: 'a', to: { index: 1 } } } });
    expect(stackPlan(sibs, 'c', 'back')).toStrictEqual({ ok: true, op: { op: 'reorderElement', args: { id: 'c', to: { index: 0 } } } });
    expect(stackPlan(sibs, 'b', 'front')).toStrictEqual({ ok: true, op: { op: 'batch', args: { title: 'Arrange', ops: [
      { op: 'setStyle', args: { id: 'b', style: { zIndex: 5 } } },
      { op: 'reorderElement', args: { id: 'b', to: { index: 3 } } },
    ] } } });
  });

  it('never plans a negative z-index', () => {
    const sibs = [at('under', -1), at('a', 3)];
    expect(stackPlan(sibs, 'a', 'back')).toMatchObject({ ok: false });
    expect(stackPlan([at('under', -1), at('a', 0), at('b', 3)], 'b', 'backward'))
      .toStrictEqual({ ok: true, op: { op: 'batch', args: { title: 'Arrange', ops: [
        { op: 'setStyle', args: { id: 'b', style: { zIndex: 0 } } },
        { op: 'reorderElement', args: { id: 'b', to: { index: 1 } } },
      ] } } });
  });

  it('refuses a static target among z-indexed siblings', () => {
    const sibs = [auto('text', false), at('chip', 2)];
    expect(stackPlan(sibs, 'text', 'front')).toMatchObject({ ok: false, reason: expect.stringContaining('static') });
  });

  it('moves a static target among static siblings with a DOM move alone', () => {
    expect(stackPlan([stat('a'), stat('b'), at('c', 2)], 'a', 'forward')).toStrictEqual(move('a', 1));
  });

  it('paints static siblings below positioned ones whatever the source order', () => {
    const sibs = [at('p', 2), stat('s')];
    expect(stackPlan(sibs, 'p', 'backward')).toMatchObject({ ok: false });
    expect(stackPlan(sibs, 'p', 'back')).toMatchObject({ ok: false });
    expect(stackPlan([at('p', 0), stat('s')], 'p', 'front')).toMatchObject({ ok: false });
    expect(stackPlan([auto('p'), stat('s')], 's', 'front')).toMatchObject({ ok: false });
    expect(stackPlan([stat('s'), auto('p'), at('q', 3)], 'q', 'backward')).toStrictEqual({ ok: true, op: { op: 'batch', args: { title: 'Arrange', ops: [
      { op: 'setStyle', args: { id: 'q', style: { zIndex: 0 } } },
      { op: 'reorderElement', args: { id: 'q', to: { index: 1 } } },
    ] } } });
  });

  it('keeps a negative z-index it already has and only moves in the DOM', () => {
    expect(stackPlan([at('u', -1), at('a', -1)], 'a', 'backward')).toStrictEqual(move('a', 0));
  });

  it('refuses a two-step plan for an element address, which a batch cannot carry', () => {
    const sibs = [auto('b'), at('g1>div.a', 1), auto('c')];
    expect(stackPlan(sibs, 'g1>div.a', 'back')).toMatchObject({ ok: false, reason: expect.stringContaining('id') });
    expect(stackPlan([at('x', 1), at('g1>div.a', 0)], 'g1>div.a', 'front'))
      .toStrictEqual({ ok: true, op: { op: 'setStyle', args: { id: 'g1>div.a', style: { zIndex: 1 } } } });
  });

  it('refuses a z-index that is not auto or an integer, and repeated ids', () => {
    expect(stackPlan([at('a', NaN), at('b', 3)], 'b', 'back')).toMatchObject({ ok: false });
    expect(stackPlan([at('a', 1.5), at('b', 3)], 'b', 'back')).toMatchObject({ ok: false });
    expect(stackPlan([at('a', 1), at('b', 3), at('a', 5)], 'b', 'front')).toMatchObject({ ok: false });
  });

  it('refuses an unknown id or an index out of range', () => {
    expect(stackPlan(C4, 'nope', 'front')).toMatchObject({ ok: false });
    expect(stackPlan(C4, 'bugchip', { index: 26 })).toMatchObject({ ok: false });
    expect(stackPlan(C4, 'bugchip', { index: -1 })).toMatchObject({ ok: false });
  });
});
