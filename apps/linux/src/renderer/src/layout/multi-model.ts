// The multi-selection inspector's model: the header, and the set's union X/Y as one move
// through arrange's unionMove (packages/app-core/src/arrange.ts).
import { arrangeItem, arrangeOp, type ArrangeItem, unionOf } from '@sage/app-core/arrange';
import type { ElementResult } from '@sage/app-core/build-protocol';
import type { EditOp } from '@sage/app-core/edit-protocol';
import type { SelectionItem } from '../../../shared/state.ts';
import { fillBorderOp, inlineFillToken, withVisibleBorder, type FillBorder, type ThemeToken } from '../thumbs/inspector-model.ts';

/** A move ignores the stage size (only align to the slide reads it). */
const MOVE_STAGE = { width: 0, height: 0 };

/** The inspector's header for a set: '2 objects'. */
export const multiTitle = (count: number): string => `${count} objects`;

/** A member as arrange sees it: its CSS box, its stage box and unit; one in the page flow moves as position:relative. */
const itemOf = (o: SelectionItem, place: NonNullable<SelectionItem['place']>): ArrangeItem =>
  arrangeItem({ id: o.id, left: o.left, top: o.top, width: o.width, height: o.height, movable: true,
    rect: place.stage, unit: place.unit, ...(place.flow ? { position: 'relative' } : {}) });

/**
 * The movable members as arrange items; null when the canvas did not say where one of them sits
 * on the stage (its CSS left/top alone is no stage position), so the set is not moved by a guess.
 */
export function setMovers(items: readonly SelectionItem[]): ArrangeItem[] | null {
  const movable = items.filter((i) => i.movable);
  const placed = movable.flatMap((i) => (i.place ? [itemOf(i, i.place)] : []));
  return placed.length === movable.length ? placed : null;
}

/** Where the union arrange moves starts on the stage, or undefined when none can move or one cannot be placed. */
export function unionOrigin(items: readonly SelectionItem[]): { x: number; y: number } | undefined {
  const movers = setMovers(items);
  const u = movers ? unionOf(movers) : undefined;
  return u && { x: u.x, y: u.y };
}

/** One undo step moving the set so its union starts at x and or y; undefined when nothing changes. Throws when a member cannot be placed. */
export function unionMoveOp(items: readonly SelectionItem[], to: { x?: number; y?: number }): EditOp | undefined {
  const movers = setMovers(items);
  if (!movers) throw new Error('the canvas did not report where every member sits on the stage');
  return arrangeOp(movers, { kind: 'move', ...to }, MOVE_STAGE);
}

/** The members Fill & Border styles: painted ones, less arrows (their stroke has its own section) and addresses (a batch carries element ids only). */
export const paintedMembers = (items: readonly SelectionItem[]): SelectionItem[] =>
  items.filter((i) => i.paint && i.tag !== 'x-arrow' && !i.id.includes('>'));

/**
 * One undo step applying a Fill & Border change to every painted member. A border width or colour
 * also sets solid on each member that draws no border, as the single inspector does, so no member
 * gets an invisible border and a dashed member keeps its dashes. Throws when styleAll refuses the set.
 */
export function setFillBorderOp(items: readonly SelectionItem[], change: Partial<FillBorder>): EditOp | undefined {
  const members = paintedMembers(items);
  const own = members.flatMap((m) => fillBorderOp([m.id], withVisibleBorder(m.paint?.borderStyle ?? 'none', change)) ?? []);
  const set = fillBorderOp(members.map((m) => m.id), change);
  if (set?.op !== 'batch') return own[0];
  return { op: 'batch', args: { ...set.args, ops: own.flatMap((o) => (o.op === 'batch' ? o.args.ops : [o])) } };
}

/** The theme token the shown member's inline fill names: talk.element is the primary's, so only when the shown member is the primary. */
export function shownFillToken(element: ElementResult | null, shownId: string, primary?: string): ThemeToken | undefined {
  return element && shownId === primary && element.ids[0] === shownId ? inlineFillToken(element.html) : undefined;
}
