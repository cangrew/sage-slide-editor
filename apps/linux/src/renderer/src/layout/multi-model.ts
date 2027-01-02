// The multi-selection inspector's model: the header, and the set's union X/Y as one move
// through arrange's unionMove (packages/app-core/src/arrange.ts).
import { arrangeItem, arrangeOp, type ArrangeItem } from '@sage/app-core/arrange';
import type { EditOp } from '@sage/app-core/edit-protocol';
import type { SelectionItem } from '../../../shared/state.ts';

/** A move ignores the stage size (only align to the slide reads it). */
const MOVE_STAGE = { width: 0, height: 0 };

/** The inspector's header for a set: '2 objects'. */
export const multiTitle = (count: number): string => `${count} objects`;

/** A member as arrange sees it: its CSS box stands in for its stage box (a top-level object, unit 1). */
const itemOf = (o: SelectionItem): ArrangeItem =>
  arrangeItem({ id: o.id, left: o.left, top: o.top, width: o.width, height: o.height, movable: o.movable,
    rect: { x: o.left, y: o.top, w: o.width, h: o.height } });

/** Where the movable members' union starts, or undefined when none can move. */
export function unionOrigin(items: readonly SelectionItem[]): { x: number; y: number } | undefined {
  const movable = items.filter((i) => i.movable);
  if (movable.length === 0) return undefined;
  return { x: Math.min(...movable.map((i) => i.left)), y: Math.min(...movable.map((i) => i.top)) };
}

/** One undo step moving the set so its union starts at x and or y; undefined when nothing changes. */
export const unionMoveOp = (items: readonly SelectionItem[], to: { x?: number; y?: number }): EditOp | undefined =>
  arrangeOp(items.map(itemOf), { kind: 'move', ...to }, MOVE_STAGE);
