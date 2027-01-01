// Arrange: plan the edit that restacks an element among its siblings so the painted order
// really changes. A plain reorderElement moves the element in the DOM, but a sibling with a
// z-index (#bugchip carries an inline z-index:1 in dfb.html) paints by that z-index first, so
// moving in the source alone would do nothing visible. When any sibling has a z-index the plan
// also sets the element's zIndex to its new neighbour's, in one batch, one undo step.

import type { EditOp, LeafEditOp, StackTo } from './edit-protocol.ts';

/** A sibling as the canvas reports it: its computed z-index and whether it is positioned. */
export interface StackSibling {
  id: string;
  z: number | 'auto';
  positioned: boolean;
}

export type StackPlan = { ok: true; op: EditOp } | { ok: false; reason: string };

const ARRANGE = 'Arrange';
const refuse = (reason: string): StackPlan => ({ ok: false, reason });
const zOf = (s: StackSibling): number => (s.z === 'auto' ? 0 : s.z);

/** Siblings back to front: by z-index, then by source order (auto paints as 0). */
function paintOrder(siblings: readonly StackSibling[]): StackSibling[] {
  return siblings
    .map((s, dom) => ({ s, dom }))
    .sort((a, b) => zOf(a.s) - zOf(b.s) || a.dom - b.dom)
    .map(({ s }) => s);
}

/** The painted index `to` names for the element at painted index `at`, or undefined. */
function paintTarget(to: StackTo, at: number, count: number): number | undefined {
  if (typeof to === 'object') {
    return Number.isInteger(to.index) && to.index >= 0 && to.index < count ? to.index : undefined;
  }
  switch (to) {
    case 'front': return count - 1;
    case 'back': return 0;
    case 'forward': return Math.min(at + 1, count - 1);
    case 'backward': return Math.max(at - 1, 0);
    default: return undefined;
  }
}

/** The final sibling index that puts the element at `from` right above or below the one at `by`. */
function domIndex(from: number, by: number, above: boolean): number {
  if (above) return by > from ? by : by + 1;
  return by > from ? by - 1 : by;
}

/**
 * Plan restacking #id among `siblings` (all of its element siblings, in source order) to `to`,
 * where an index is a painted position (0 is the back). Refuses an unknown id, a bad index, a
 * move that changes nothing, a static element among z-indexed siblings (z-index has no effect
 * on it) and a move that would need a negative z-index.
 */
export function stackPlan(siblings: readonly StackSibling[], id: string, to: StackTo, scene?: string): StackPlan {
  const from = siblings.findIndex((s) => s.id === id);
  if (from < 0) return refuse(`#${id} is not among the siblings`);
  const me = siblings[from]!;
  const painted = paintOrder(siblings);
  const at = painted.indexOf(me);
  const t = paintTarget(to, at, painted.length);
  if (t === undefined) return refuse(`${JSON.stringify(to)} is not front, back, forward, backward or a sibling index`);
  if (t === at) return refuse(`#${id} is already there`);
  const where = scene === undefined ? {} : { scene };
  const move = (index: StackTo): LeafEditOp => ({ op: 'reorderElement', args: { id, to: index, ...where } });
  if (siblings.every((s) => s.z === 'auto')) return { ok: true, op: move(typeof to === 'object' ? { index: t } : to) };
  if (!me.positioned) return refuse(`#${id} is static, so a z-index would not change how it paints; give it a position first`);

  const neighbour = painted[t]!;
  const z = zOf(neighbour);
  if (z < 0) return refuse(`#${id} would need a negative z-index to go behind #${neighbour.id}`);
  const index = domIndex(from, siblings.indexOf(neighbour), t > at);
  const ops: LeafEditOp[] = [
    ...(z === zOf(me) ? [] : [{ op: 'setStyle', args: { id, style: { zIndex: z }, ...where } } as const]),
    ...(index === from ? [] : [move({ index })]),
  ];
  return { ok: true, op: ops.length === 1 ? ops[0]! : { op: 'batch', args: { title: ARRANGE, ops } } };
}
