// Align, distribute and match size over the selected objects (or the slide): reads the members'
// boxes from the canvas, runs @sage/app-core's arrangeOp and applies its op as one undo step.
import { arrangeOp, type ArrangeCommand, type ArrangeItem, type StageSize } from '@sage/app-core/arrange';
import type { EditOp, EditResult } from '@sage/app-core/edit-protocol';
import { isCanvasMemberIds } from '@sage/app-core/inspector-canvas';
import { ALIGN_EDGES, ALIGN_TARGETS, DISTRIBUTE_AXES, MATCH_DIMENSIONS } from '../../shared/commands/layout.ts';
import type { AppState } from '../../shared/state.ts';
import { isOwnLocked } from '../../shared/state/layers.ts';
import type { Store } from '../state/store.ts';

export interface ArrangeControllerOptions {
  store: Store<AppState>;
  /** The canvas takes edits now (an editable talk, paused, not suspended). */
  editable: () => boolean;
  /** The selected members' boxes (null when the overlay is off or its answer is bad). */
  items: () => Promise<ArrangeItem[] | null>;
  /** The ids of the editing selection (what Lock acts on when it names no ids). */
  selectedIds: () => string[];
  /** Applies an edit as one undo step (undefined when it failed; the error is shown). */
  apply: (op: EditOp) => Promise<EditResult | undefined>;
}

/** The stage canvas.js measures in (stage px). */
export const STAGE: StageSize = { width: 1920, height: 1080 };
export type LayoutCommand = Exclude<ArrangeCommand, { kind: 'move' }>;

/** The fewest selected objects each command acts on. */
export function minObjects(c: LayoutCommand): number {
  if (c.kind === 'distribute') return 3;
  return c.kind === 'align' && c.to === 'slide' ? 1 : 2;
}

const VERBS: Record<LayoutCommand['kind'], string> = { align: 'align', distribute: 'distribute', match: 'match size' };
const known = (list: readonly string[], ...values: string[]) => values.find((v) => !list.includes(v)) ?? null;

/** The part of `c` that is not a known value (the page or a script may send anything), else null. */
function badPart(c: LayoutCommand): string | null {
  if (c.kind === 'align') return known(ALIGN_EDGES, c.edge) ?? known(ALIGN_TARGETS, c.to);
  return c.kind === 'distribute' ? known(DISTRIBUTE_AXES, c.axis) : known(MATCH_DIMENSIONS, c.dimension);
}

/** One undo step setting (a bare attribute) or removing data-locked on each id. */
export function lockOp(ids: readonly string[], locked: boolean): EditOp {
  const ops = ids.map((id) => ({ op: 'setAttr' as const, args: { id, name: 'data-locked', value: locked ? true as const : null } }));
  return { op: 'batch', args: { title: locked ? 'Lock' : 'Unlock', ops } };
}

export class ArrangeController {
  private busy = false;
  constructor(private readonly opts: ArrangeControllerOptions) {}

  /** Runs `c` on the selection as one undo step; false (with a status or error) when it did not. A run while one is pending is dropped. */
  async run(c: LayoutCommand): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    try {
      return await this.arrange(c);
    } finally {
      this.busy = false;
    }
  }

  /** Locks or unlocks `ids` (else the selection) as one undo step; false (with a status) when it did not. */
  async lock(locked: boolean, ids = this.opts.selectedIds()): Promise<boolean> {
    const verb = locked ? 'lock' : 'unlock';
    if (!ids.length || !isCanvasMemberIds(ids)) return this.refuse(`Select an object with an id to ${verb} it.`);
    if (!this.opts.editable()) return this.refuse(`Objects can be ${verb}ed only on a paused, editable talk.`);
    // An id whose own data-locked is already as asked would be an empty undo step (an inherited lock stays).
    const layers = this.opts.store.state.layers;
    const todo = ids.filter((id) => isOwnLocked(layers, id, !locked) !== locked);
    if (!todo.length) return this.refuse(locked ? 'Already locked.' : 'Not locked itself: unlock the object that contains it.');
    return (await this.opts.apply(lockOp(todo, locked))) !== undefined;
  }

  private async arrange(c: LayoutCommand): Promise<boolean> {
    const bad = badPart(c), verb = VERBS[c.kind], min = minObjects(c);
    if (bad !== null) return this.refuse(`Cannot ${verb} by "${bad}".`);
    if (!this.opts.editable()) return this.refuse('Objects can be arranged only on a paused, editable talk.');
    const items = await this.opts.items();
    if (!items) return this.refuse('Could not read the selected objects.');
    if (items.length < min) return this.refuse(min === 1 ? `Select an object to ${verb} it.` : `Select at least ${min} objects to ${verb} them.`);
    const movable = items.filter((i) => i.movable).length;
    if (movable < min) return this.refuse(`Only ${movable} of these objects can be moved.`);
    let op: EditOp | undefined;
    try {
      op = arrangeOp(items, c, STAGE);
    } catch (e) {
      this.opts.store.set('error', `Could not ${verb}: ${(e as Error).message}`);
      return false;
    }
    if (!op) return this.refuse('Nothing to change.');
    return (await this.opts.apply(op)) !== undefined;
  }

  private refuse(status: string): false {
    this.opts.store.set('status', status);
    return false;
  }
}
