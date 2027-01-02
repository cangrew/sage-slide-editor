// Group and Ungroup (Ctrl+G, Ctrl+Shift+G). canvas.js plans each by a live-DOM trial; the plan
// comes from a page that runs talk JS, so main checks it names exactly the selection with finite
// numbers before sending one groupElements or ungroupElement edit (one undo step). A refusal, the
// page's or the sidecar's, goes to the status line with an Ask Claude action.
import { z } from 'zod';
import type { ComposeParams, ComposeResult } from '@sage/app-core/build-protocol';
import type { EditOp, EditResult } from '@sage/app-core/edit-protocol';
import { selectedIds, type AppState } from '../../shared/state.ts';
import type { Store } from '../state/store.ts';
import { describeIds } from '../build/controller.ts';

export interface GroupControllerOptions {
  store: Store<AppState>;
  /** The canvas takes edits now (an editable talk, paused, not suspended). */
  editable: () => boolean;
  /** The page's planGroup and planUngroup answers, unchecked (null when the overlay is off). */
  planGroup: (ids: readonly string[]) => Promise<unknown>;
  planUngroup: (id: string) => Promise<unknown>;
  /** The id of the scene the canvas shows, or null. */
  activeRoot: () => Promise<string | null>;
  /** talk.compose id: a fresh id for the wrapper. */
  composeId: (p: Extract<ComposeParams, { intent: 'id' }>) => Promise<ComposeResult>;
  /** Applies the edit as one undo step (undefined when it failed; the error is shown). */
  apply: (op: EditOp) => Promise<EditResult | undefined>;
  /** Selects `ids` once the canvas reloads; returns its cancel. */
  selectAfterReload: (ids: readonly string[]) => () => void;
}

/** Group can run: an editable, paused canvas with two or more objects selected. */
export function canGroup(s: AppState): boolean {
  return s.editing.canEdit && !s.playback.playing && selectedIds(s.editing).length >= 2;
}

/** Ungroup can run: an editable, paused canvas with one div selected. */
export function canUngroup(s: AppState): boolean {
  const o = s.editing.selection;
  return s.editing.canEdit && !s.playback.playing && !s.editing.multi.length && o?.tag.toLowerCase() === 'div';
}

const num = z.number(); // zod 4 numbers are finite
const place = z.strictObject({ left: num, top: num });
const refusalSchema = z.object({ ok: z.literal(false), reason: z.string(), message: z.string().max(1000) });
const groupPlanSchema = z.object({
  ok: z.literal(true), ids: z.array(z.string()),
  box: z.strictObject({ left: num, top: num, width: num.nonnegative(), height: num.nonnegative() }),
  children: z.record(z.string(), place),
});
const ungroupPlanSchema = z.object({ ok: z.literal(true), id: z.string(), children: z.record(z.string(), place) });

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && new Set(a).size === a.length && b.every((x) => a.includes(x));

export class GroupController {
  constructor(private readonly opts: GroupControllerOptions) {}

  /** Wraps the selected objects in an x-group div (made app) and selects it. */
  async group(): Promise<boolean> {
    const s = this.opts.store.state;
    const ids = selectedIds(s.editing);
    if (!canGroup(s) || !this.opts.editable()) return false;
    const what = `group ${describeIds(ids)}`;
    const raw = await this.opts.planGroup(ids);
    const plan = groupPlanSchema.safeParse(raw).data;
    if (!plan || !sameSet(ids, plan.ids) || !sameSet(plan.ids, Object.keys(plan.children))) return this.refused(what, ids[0]!, raw);
    const root = await this.opts.activeRoot();
    if (!root) return this.refuse(what, ids[0]!, 'no scene is shown');
    let id: string | undefined;
    try { id = (await this.opts.composeId({ intent: 'id', root, kind: 'group' })).ids[0]; } catch (e) { return this.refuse(what, ids[0]!, (e as Error).message); }
    if (!id) return false;
    const { box, children } = plan;
    return this.run(what, ids[0]!, [id], { op: 'groupElements', args: { ids: plan.ids, id, box, children, made: 'app' } });
  }

  /** Removes the selected wrapper, keeping its children in place, and selects them. */
  async ungroup(): Promise<boolean> {
    const s = this.opts.store.state;
    const id = s.editing.selection?.id;
    if (!id || !canUngroup(s) || !this.opts.editable()) return false;
    const what = `ungroup #${id}`;
    const raw = await this.opts.planUngroup(id);
    const plan = ungroupPlanSchema.safeParse(raw).data;
    const kids = plan ? Object.keys(plan.children) : [];
    if (!plan || plan.id !== id || !kids.length) return this.refused(what, id, raw);
    return this.run(what, id, kids, { op: 'ungroupElement', args: { id, children: plan.children } });
  }

  private async run(what: string, about: string, select: readonly string[], op: EditOp): Promise<boolean> {
    if (!this.opts.editable()) return false; // play or presenting began while planning
    const cancel = this.opts.selectAfterReload(select);
    this.opts.store.set('error', null); // so only this edit's own error can be quoted below
    if (await this.opts.apply(op)) return true;
    cancel();
    return this.refuse(what, about, this.opts.store.state.error ?? 'the edit was refused');
  }

  /** A checked page refusal is shown; any other answer (a bad plan, or none) is dropped. */
  private refused(what: string, about: string, raw: unknown): false {
    const r = refusalSchema.safeParse(raw).data;
    return r ? this.refuse(what, about, r.message) : false;
  }

  private refuse(what: string, about: string, why: string): false {
    const status = `Could not ${what}: ${why}`;
    const draft = `I tried to ${what}, and it was refused: ${why}. Can you make this change, or tell me what blocks it?`;
    this.opts.store.update((s) => ({ ...s, status, statusAsk: { status, ask: { id: about, topic: 'element', draft } } }));
    return false;
  }
}
