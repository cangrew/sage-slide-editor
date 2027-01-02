// Arrange: plan the edit that restacks an element among its siblings so the painted order
// really changes. A plain reorderElement moves the element in the DOM, but a sibling with a
// z-index (#bugchip carries an inline z-index:1 in dfb.html) paints by that z-index first, so
// moving in the source alone would do nothing visible. When any sibling has a z-index the plan
// also sets the element's zIndex to its new neighbour's, in one batch, one undo step. Joining an
// auto neighbour writes z-index:0, which paints the same but makes the element a stacking context.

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
const MAX_Z = 2147483647;
const zOf = (s: StackSibling): number => (s.z === 'auto' || !s.positioned ? 0 : s.z);
/** CSS paint layers: positioned with a negative z-index, then static, then positioned z >= 0. */
const layerOf = (s: StackSibling): number => (!s.positioned ? 1 : zOf(s) < 0 ? 0 : 2);
/** An element address (no id yet): the sidecar takes one alone but not inside a batch. */
const isAddress = (id: string) => id.includes('>');

/** Why the siblings (reported by the untrusted canvas page) are unusable, or undefined. */
function badSiblings(siblings: readonly StackSibling[]): string | undefined {
  if (new Set(siblings.map((s) => s.id)).size !== siblings.length) return 'the siblings repeat an id';
  const bad = siblings.find((s) => s.z !== 'auto' && !(Number.isInteger(s.z) && Math.abs(s.z) <= MAX_Z));
  return bad && `#${bad.id} has z-index ${String(bad.z)}, not auto or an integer`;
}

/** Siblings back to front: by layer, then z-index (auto paints as 0), then source order. */
export function paintOrder<T extends StackSibling>(siblings: readonly T[]): T[] {
  return siblings
    .map((s, dom) => ({ s, dom }))
    .sort((a, b) => layerOf(a.s) - layerOf(b.s) || zOf(a.s) - zOf(b.s) || a.dom - b.dom)
    .map(({ s }) => s);
}

/** True when the DOM order alone decides painting: all static, or all positioned with z-index auto. */
const domOnly = (siblings: readonly StackSibling[]) =>
  siblings.every((s) => !s.positioned) || siblings.every((s) => s.positioned && s.z === 'auto');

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

/** The final index in a list that puts the item at `from` right above or below the one at `by`. */
export function domIndex(from: number, by: number, above: boolean): number {
  if (above) return by > from ? by : by + 1;
  return by > from ? by - 1 : by;
}

/**
 * Plan restacking #id among `siblings` (all of its element siblings, in source order) to `to`,
 * where an index is a painted position (0 is the back). Refuses bad siblings, an unknown id, a
 * bad index, a move that changes nothing, a move between a static and a positioned layer (that
 * needs a position or a negative z-index), a new negative z-index, and a two-step plan for an
 * element address (assign it an id first).
 */
export function stackPlan(siblings: readonly StackSibling[], id: string, to: StackTo, scene?: string): StackPlan {
  const bad = badSiblings(siblings);
  if (bad !== undefined) return refuse(bad);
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
  if (domOnly(siblings)) return { ok: true, op: move(typeof to === 'object' ? { index: t } : to) };

  const neighbour = painted[t]!;
  if (!me.positioned && neighbour.positioned) return refuse(`#${id} is static, so it paints under every positioned sibling; give it a position first`);
  if (me.positioned && !neighbour.positioned) return refuse(`#${id} is positioned and cannot paint among the static siblings`);
  const z = zOf(neighbour);
  if (z < 0 && z !== zOf(me)) return refuse(`#${id} would need a negative z-index to go behind #${neighbour.id}`);
  const index = domIndex(from, siblings.indexOf(neighbour), t > at);
  const ops: LeafEditOp[] = [
    ...(z === zOf(me) ? [] : [{ op: 'setStyle', args: { id, style: { zIndex: z }, ...where } } as const]),
    ...(index === from ? [] : [move({ index })]),
  ];
  if (ops.length > 1 && isAddress(id)) return refuse(`"${id}" is an element address; give the element an id first`);
  return { ok: true, op: ops.length === 1 ? ops[0]! : { op: 'batch', args: { title: ARRANGE, ops } } };
}
