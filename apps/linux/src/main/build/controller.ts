// Direct building (insert, delete, duplicate, arrange, images, the object clipboard). Every action
// first checks that the canvas is editable now. Delete runs (talk.compose, then talk.edit as one
// undo step), as does Insert (talk.compose insert at the selected hold's beat), and Arrange
// (stackPlan over the siblings the canvas reports); the other actions arrive in later steps, so
// for now each one only answers whether it would have run.
import type { ComposeDeleteResult, ComposeParams, ComposeResult } from '@sage/app-core/build-protocol';
import type { EditOp, EditResult } from '@sage/app-core/edit-protocol';
import type { CanvasStackEntry } from '@sage/app-core/inspector-canvas';
import { stackPlan, type StackSibling } from '@sage/app-core/stack-plan';
import type { AppState } from '../../shared/state.ts';
import type { ArrangeDirection, InsertKind } from '../../shared/commands/build.ts';
import type { Store } from '../state/store.ts';

export interface BuildControllerOptions {
  store: Store<AppState>;
  /** The canvas takes edits now (an editable talk, paused, not suspended). */
  editable: () => boolean;
  /** talk.compose on the open talk's sidecar (throws when it refuses or no sidecar runs). */
  compose: (p: Extract<ComposeParams, { intent: 'delete' }>) => Promise<ComposeDeleteResult>;
  /** talk.compose for an insert (throws when it refuses, as in a chapter with no scene). */
  composeInsert: (p: Extract<ComposeParams, { intent: 'insert' }>) => Promise<ComposeResult>;
  /** The id of the scene the canvas shows, or null (then the sidecar picks the beat's only root). */
  activeRoot: () => Promise<string | null>;
  /** The element siblings of `id` as the canvas reports them (null when it cannot). */
  stack: (id: string) => Promise<CanvasStackEntry[] | null>;
  /** Saves text being edited in place (its save may reload the canvas, so it runs before an insert). */
  saveText: () => Promise<void>;
  /** Selects the new object once the canvas reloads, with the caret in it for a text box; returns its cancel. */
  selectAfterReload: (id: string, text: boolean) => () => void;
  /** Applies a composed edit as one undo step (undefined when it failed; the error is shown). */
  apply: (op: EditOp) => Promise<EditResult | undefined>;
}

export const PLAYING_STATUS = 'Pause the film to insert or change objects.';
export const NOT_EDITABLE_STATUS = 'Objects can be changed only on a paused, editable talk.';
export const TEXT_EDITING_STATUS = 'Finish editing the text before deleting the object.';
export const NO_SELECTION_STATUS = 'Select an object to delete.';
export const NO_BEAT_STATUS = 'Select a hold of the talk to insert at.';
export const NO_ARRANGE_SELECTION_STATUS = 'Select an object to arrange.';

/** The text a new text box starts with (selected, so typing replaces it). */
export const NEW_TEXT = 'Text';

type InsertParams = Extract<ComposeParams, { intent: 'insert' }>;

/** What talk.compose is asked for each Insert kind (a line is an arrow without heads). */
function insertShape(kind: InsertKind): Pick<InsertParams, 'kind' | 'head' | 'text'> {
  if (kind === 'line') return { kind: 'arrow', head: 'none' };
  return kind === 'text' ? { kind, text: NEW_TEXT } : { kind };
}

/** The beat of the selected hold, where an insert lands (undefined when no hold with a beat is selected). */
export function selectedBeat(s: AppState): string | undefined {
  return s.document.holds.find((h) => h.index === s.playback.selectedHold)?.beat;
}

/** The refs named in the status line; the rest are counted. */
export const MAX_LISTED_JS_REFS = 3;

const describeRef = (r: ComposeDeleteResult['jsRefs'][number]) => `${r.beat} ${r.file} ${r.method}${r.sel === null ? '' : `(${r.sel})`}`;

/** The status after a delete whose element JS still animates (the motion files are left alone). */
export function jsRefsStatus(id: string, refs: ComposeDeleteResult['jsRefs']): string | null {
  if (!refs.length) return null;
  const listed = refs.slice(0, MAX_LISTED_JS_REFS).map(describeRef).join(', ');
  const more = refs.length > MAX_LISTED_JS_REFS ? `, and ${refs.length - MAX_LISTED_JS_REFS} more` : '';
  return `Deleted #${id}; JS still refers to it: ${listed}${more}`;
}

/**
 * The canvas's siblings as stackPlan takes them. One without a key gets a placeholder so the plan
 * can still step over it by index; a placeholder that equals a real id is refused as a repeated id.
 */
export function stackSiblings(entries: readonly CanvasStackEntry[]): StackSibling[] {
  return entries.map((e, i) => ({ id: e.id ?? `(sibling ${i + 1})`, z: e.z, positioned: e.position !== 'static' }));
}

export class BuildController {
  constructor(private readonly opts: BuildControllerOptions) {}

  /** Whether a build action may run now; when not, the status line says why. */
  ready(): boolean {
    if (this.opts.store.state.playback.playing) return this.refuse(PLAYING_STATUS);
    if (!this.opts.editable()) return this.refuse(NOT_EDITABLE_STATUS);
    return true;
  }

  /** Inserts `kind` at the selected hold's beat in the shown scene, as one undo step, and selects it. */
  async insert(kind: InsertKind): Promise<boolean> {
    if (!this.ready()) return false;
    // A save that reloads the canvas would otherwise use up the new object's pending selection.
    await this.opts.saveText();
    const beat = selectedBeat(this.opts.store.state);
    if (!beat) return this.refuse(NO_BEAT_STATUS);
    const root = await this.opts.activeRoot();
    const shape = insertShape(kind);
    let composed: ComposeResult;
    try {
      composed = await this.opts.composeInsert({ intent: 'insert', ...shape, beat, ...(root ? { root } : {}) });
      if (!composed.op || !composed.ids[0]) throw new Error('talk.compose returned no edit');
    } catch (e) {
      this.opts.store.set('error', `Could not insert ${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}: ${(e as Error).message}`);
      return false;
    }
    // Play or a suspended overlay during the compose must still keep the edit out.
    if (!this.ready()) return false;
    const cancel = this.opts.selectAfterReload(composed.ids[0], shape.kind === 'text');
    if (await this.opts.apply(composed.op)) return true;
    cancel(); // the reload that drops the failed edit restores the previous selection
    return false;
  }
  /** Deletes `id` (default: the selection) and what it holds, with its build steps, as one undo step. */
  async delete(id = this.opts.store.state.editing.selection?.id): Promise<boolean> {
    if (!this.ready()) return false;
    if (this.opts.store.state.editing.textEditing !== null) return this.refuse(TEXT_EDITING_STATUS);
    if (!id) return this.refuse(NO_SELECTION_STATUS);
    let composed: ComposeDeleteResult;
    try {
      composed = await this.opts.compose({ intent: 'delete', ids: [id] });
    } catch (e) {
      this.opts.store.set('error', `Could not delete #${id}: ${(e as Error).message}`);
      return false;
    }
    if (!(await this.opts.apply(composed.op))) return false;
    const status = jsRefsStatus(id, composed.jsRefs);
    if (status) this.opts.store.set('status', status);
    return true;
  }
  async duplicate(): Promise<boolean> { return this.ready(); }
  /** Restacks the selection among its siblings (with a z-index change when one paints by it), as one undo step. */
  async arrange(to: ArrangeDirection): Promise<boolean> {
    if (!this.ready()) return false;
    if (this.opts.store.state.editing.textEditing !== null) return this.refuse(TEXT_EDITING_STATUS);
    const id = this.opts.store.state.editing.selection?.id;
    if (!id) return this.refuse(NO_ARRANGE_SELECTION_STATUS);
    const entries = await this.opts.stack(id);
    const plan = entries ? stackPlan(stackSiblings(entries), id, to) : { ok: false as const, reason: 'the canvas did not report its siblings' };
    if (!plan.ok) return this.refuse(`Could not arrange #${id}: ${plan.reason}`);
    if (!this.ready()) return false;
    // The edit reloads the canvas: select the element again once it shows its new place. An
    // address names another element after the move, so the reload keeps the adopted selection.
    const cancel = id.includes('>') ? () => {} : this.opts.selectAfterReload(id, false);
    if (await this.opts.apply(plan.op)) return true;
    cancel();
    return false;
  }
  async insertImage(): Promise<boolean> { return this.ready(); }
  async replaceImage(): Promise<boolean> { return this.ready(); }
  async cut(): Promise<boolean> { return this.ready(); }
  // Copying changes nothing, so the step that implements it may want a lighter gate
  // (a selection and not playing) than the editable check the mutating actions need.
  async copy(): Promise<boolean> { return this.ready(); }
  async paste(): Promise<boolean> { return this.ready(); }

  private refuse(status: string): false {
    this.opts.store.set('status', status);
    return false;
  }
}
