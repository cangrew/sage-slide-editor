// Direct building (insert, delete, duplicate, arrange, images, the object clipboard). Every action
// first checks that the canvas is editable now. Delete runs (talk.compose, then talk.edit as one
// undo step); the other actions arrive in later steps, so for now each one only answers whether
// it would have run.
import type { ComposeDeleteResult, ComposeParams } from '@sage/app-core/build-protocol';
import type { EditOp, EditResult } from '@sage/app-core/edit-protocol';
import type { AppState } from '../../shared/state.ts';
import type { ArrangeDirection, InsertKind } from '../../shared/commands/build.ts';
import type { Store } from '../state/store.ts';

export interface BuildControllerOptions {
  store: Store<AppState>;
  /** The canvas takes edits now (an editable talk, paused, not suspended). */
  editable: () => boolean;
  /** talk.compose on the open talk's sidecar (throws when it refuses or no sidecar runs). */
  compose: (p: Extract<ComposeParams, { intent: 'delete' }>) => Promise<ComposeDeleteResult>;
  /** Applies a composed edit as one undo step (undefined when it failed; the error is shown). */
  apply: (op: EditOp) => Promise<EditResult | undefined>;
}

export const PLAYING_STATUS = 'Pause the film to insert or change objects.';
export const NOT_EDITABLE_STATUS = 'Objects can be changed only on a paused, editable talk.';
export const TEXT_EDITING_STATUS = 'Finish editing the text before deleting the object.';
export const NO_SELECTION_STATUS = 'Select an object to delete.';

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

export class BuildController {
  constructor(private readonly opts: BuildControllerOptions) {}

  /** Whether a build action may run now; when not, the status line says why. */
  ready(): boolean {
    if (this.opts.store.state.playback.playing) return this.refuse(PLAYING_STATUS);
    if (!this.opts.editable()) return this.refuse(NOT_EDITABLE_STATUS);
    return true;
  }

  async insert(_kind: InsertKind): Promise<boolean> { return this.ready(); }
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
  async arrange(_to: ArrangeDirection): Promise<boolean> { return this.ready(); }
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
