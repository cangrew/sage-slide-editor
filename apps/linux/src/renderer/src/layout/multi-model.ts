// The multi-selection inspector's model: the header, and the set's union X/Y as one move
// through arrange's unionMove (packages/app-core/src/arrange.ts).
import { arrangeItem, arrangeOp, type ArrangeItem } from '@sage/app-core/arrange';
import type { EditOp } from '@sage/app-core/edit-protocol';
import type { SelectionItem } from '../../../shared/state.ts';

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

/** Where the movable members' union starts on the stage, or undefined when none can move or one cannot be placed. */
export function unionOrigin(items: readonly SelectionItem[]): { x: number; y: number } | undefined {
  const movers = setMovers(items);
  if (!movers || movers.length === 0) return undefined;
  return { x: Math.min(...movers.map((i) => i.rect.x)), y: Math.min(...movers.map((i) => i.rect.y)) };
}

/** One undo step moving the set so its union starts at x and or y; undefined when nothing changes. Throws when a member cannot be placed. */
export function unionMoveOp(items: readonly SelectionItem[], to: { x?: number; y?: number }): EditOp | undefined {
  const movers = setMovers(items);
  if (!movers) throw new Error('the canvas did not report where every member sits on the stage');
  return arrangeOp(movers, { kind: 'move', ...to }, MOVE_STAGE);
}
