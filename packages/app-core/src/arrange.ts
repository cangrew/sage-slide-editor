// Align, distribute, match size and union moves for a selected set (D3a). Pure: geometry is in
// stage px and every delta goes back to the member's own CSS px through unit, as canvas.js does.

import { MAX_BATCH_OPS, type EditOp, type StyleArgs, styleTitle } from './edit-protocol.ts';
import { type CanvasItem, canvasItemsValid, type CanvasRect, isCanvasMemberIds, itemsEditOp } from './inspector-canvas.ts';

/**
 * One member of the set, as the canvas reports it: left, top, width and height in its own CSS px
 * (canvas box(el)); rect, its axis-aligned stage box (rotation included); unit, stage px per CSS
 * px (canvas unit(el)); position "relative" when it sits in the page flow.
 */
export interface ArrangeItem {
  id: string; left: number; top: number; width: number; height: number;
  rect: CanvasRect; unit: number; movable: boolean; position?: string;
}

export type AlignEdge = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type AlignTarget = 'selection' | 'slide';
export interface StageSize { width: number; height: number }
export type ArrangeCommand =
  | { kind: 'align'; edge: AlignEdge; to: AlignTarget }
  | { kind: 'distribute'; axis: 'horizontal' | 'vertical' }
  | { kind: 'match'; dimension: 'width' | 'height' | 'size' }
  /** Moves the set so its union starts at x and or y (stage px). */
  | { kind: 'move'; x?: number; y?: number };

/** An ArrangeItem with unit 1 and movable by default. */
export function arrangeItem(o: Omit<ArrangeItem, 'unit' | 'movable'> & Partial<ArrangeItem>): ArrangeItem {
  return { unit: 1, movable: true, ...o };
}

/** Every number the canvas reported is finite (the page runs talk JS, so it may not be). */
const allFinite = (i: ArrangeItem) => [i.left, i.top, i.width, i.height, i.unit, i.rect.x, i.rect.y, i.rect.w, i.rect.h].every(Number.isFinite);
/** The members an arrange command may change: movable, all numbers finite, with a usable unit. */
const movers = (items: ArrangeItem[]) => items.filter((i) => i.movable && allFinite(i) && i.unit > 0);
const withPosition = (i: ArrangeItem) => (i.position === undefined ? {} : { position: i.position });
/** The union of the members' stage boxes. */
function union(items: ArrangeItem[]): CanvasRect {
  const x = Math.min(...items.map((i) => i.rect.x)), y = Math.min(...items.map((i) => i.rect.y));
  const r = Math.max(...items.map((i) => i.rect.x + i.rect.w)), b = Math.max(...items.map((i) => i.rect.y + i.rect.h));
  return { x, y, w: r - x, h: b - y };
}
/** The union of the members an arrange command would change, or undefined when none can move (the inspector shows this). */
export function unionOf(items: ArrangeItem[]): CanvasRect | undefined {
  const set = movers(items);
  return set.length === 0 ? undefined : union(set);
}

/** The member moved by (dx, dy) stage px, or undefined when it would not change. An axis with no delta keeps its value. */
function shifted(i: ArrangeItem, dx: number, dy: number): CanvasItem | undefined {
  const left = dx === 0 ? i.left : Math.round(i.left + dx / i.unit), top = dy === 0 ? i.top : Math.round(i.top + dy / i.unit);
  return left === i.left && top === i.top ? undefined : { id: i.id, left, top, ...withPosition(i) };
}
const changed = (out: (CanvasItem | undefined)[]): CanvasItem[] => out.filter((i): i is CanvasItem => i !== undefined);

/** Where an edge sits in a box: [axis, fraction of the extent]. */
const EDGES: Record<AlignEdge, ['x' | 'y', number]> = {
  left: ['x', 0], center: ['x', 0.5], right: ['x', 1], top: ['y', 0], middle: ['y', 0.5], bottom: ['y', 1],
};
const edgeOf = (r: CanvasRect, edge: AlignEdge) => (EDGES[edge][0] === 'x' ? r.x + r.w * EDGES[edge][1] : r.y + r.h * EDGES[edge][1]);
/** The member moved by d stage px along x or y. */
const along = (i: ArrangeItem, horizontal: boolean, d: number) => (horizontal ? shifted(i, d, 0) : shifted(i, 0, d));

/** Lines each movable member's edge up with the same edge of the selection's union or the slide. */
export function align(items: ArrangeItem[], edge: AlignEdge, to: AlignTarget, stage: StageSize): CanvasItem[] {
  const set = movers(items);
  const target = edgeOf(to === 'slide' ? { x: 0, y: 0, w: stage.width, h: stage.height } : union(set), edge);
  const horizontal = EDGES[edge][0] === 'x';
  return changed(set.map((i) => along(i, horizontal, target - edgeOf(i.rect, edge))));
}

/** Equal gaps between 3 or more movable members; the outer two (in centre order) stay put. */
export function distribute(items: ArrangeItem[], axis: 'horizontal' | 'vertical'): CanvasItem[] {
  const set = movers(items);
  if (set.length < 3) return [];
  const h = axis === 'horizontal';
  const start = (i: ArrangeItem) => (h ? i.rect.x : i.rect.y), size = (i: ArrangeItem) => (h ? i.rect.w : i.rect.h);
  const sorted = [...set].sort((a, b) => start(a) + size(a) / 2 - (start(b) + size(b) / 2));
  const first = sorted[0]!, last = sorted[sorted.length - 1]!;
  const gap = (start(last) + size(last) - start(first) - sorted.reduce((sum, i) => sum + size(i), 0)) / (sorted.length - 1);
  const starts = sorted.map((_, n) => start(first) + sorted.slice(0, n).reduce((sum, i) => sum + size(i) + gap, 0));
  return changed(sorted.slice(1, -1).map((i, n) => along(i, h, starts[n + 1]! - start(i))));
}

/** Gives every movable member the first one's width, height or both (in stage px); top-left stays. */
export function matchSize(items: ArrangeItem[], dimension: 'width' | 'height' | 'size'): CanvasItem[] {
  const [ref, ...rest] = movers(items);
  if (ref === undefined) return [];
  const w = ref.width * ref.unit, h = ref.height * ref.unit;
  return changed(rest.map((i) => {
    const width = dimension === 'height' ? i.width : Math.max(1, Math.round(w / i.unit));
    const height = dimension === 'width' ? i.height : Math.max(1, Math.round(h / i.unit));
    if (width === i.width && height === i.height) return undefined;
    return { id: i.id, left: i.left, top: i.top, width, height, ...withPosition(i) };
  }));
}

/** Moves the movable members together so their union starts at x and or y (stage px). */
export function unionMove(items: ArrangeItem[], to: { x?: number; y?: number }): CanvasItem[] {
  if (![to.x ?? 0, to.y ?? 0].every(Number.isFinite)) throw new Error('a move target must be a finite number');
  const set = movers(items);
  const u = union(set);
  const dx = to.x === undefined ? 0 : to.x - u.x, dy = to.y === undefined ? 0 : to.y - u.y;
  return changed(set.map((i) => shifted(i, dx, dy)));
}

const VERBS: Record<ArrangeCommand['kind'], string> = { align: 'Align', distribute: 'Distribute', match: 'Match Size', move: 'Move' };
const arrangeItems = (items: ArrangeItem[], c: ArrangeCommand, stage: StageSize): CanvasItem[] =>
  c.kind === 'align' ? align(items, c.edge, c.to, stage)
    : c.kind === 'distribute' ? distribute(items, c.axis)
      : c.kind === 'match' ? matchSize(items, c.dimension) : unionMove(items, c);

/**
 * One undo step for an arrange command: a plain setStyle for one changed member, one batch for
 * more, undefined when nothing changes. Throws when more members change than one batch holds, or the
 * members break the moveMany rules (addresses, duplicate ids, unknown positions).
 */
export function arrangeOp(items: ArrangeItem[], c: ArrangeCommand, stage: StageSize): EditOp | undefined {
  const out = arrangeItems(items, c, stage);
  if (out.length === 0) return undefined;
  if (out.length > MAX_BATCH_OPS) throw new Error(`arrange changes ${out.length} objects; at most ${MAX_BATCH_OPS} fit in one edit`);
  if (!canvasItemsValid(out)) throw new Error('arrange cannot write these objects: unique element ids and known positions only');
  return itemsEditOp(VERBS[c.kind], out);
}

/** Why styleAll refuses these ids (too many for one batch, a repeat or an address); undefined when it accepts them. */
export function styleAllRefusal(ids: readonly string[]): string | undefined {
  if (ids.length <= 1) return undefined;
  if (ids.length > MAX_BATCH_OPS) return `styling ${ids.length} objects; at most ${MAX_BATCH_OPS} fit in one edit`;
  return isCanvasMemberIds([...ids]) ? undefined : 'a set can be styled only by unique element ids, not addresses';
}

/**
 * One undo step giving every id the same inline style (Fill & Border for a set): a plain setStyle
 * for one id, one batch titled like that setStyle for more, undefined without ids. Throws when the
 * ids are more than one batch holds, repeat, or include an address (a batch carries element ids only).
 */
export function styleAll(ids: readonly string[], style: StyleArgs): EditOp | undefined {
  if (ids.length <= 1) return ids[0] === undefined ? undefined : { op: 'setStyle', args: { id: ids[0], style } };
  const refused = styleAllRefusal(ids);
  if (refused) throw new Error(refused);
  return { op: 'batch', args: { title: styleTitle(style), ops: ids.map((id) => ({ op: 'setStyle', args: { id, style } })) } };
}
