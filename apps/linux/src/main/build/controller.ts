// Direct building (insert, delete, duplicate, arrange, images, the object clipboard). Every action
// first checks that the canvas is editable now. Delete runs (talk.compose, then talk.edit as one
// undo step), as does Insert (talk.compose insert at the selected hold's beat, an image after its
// file is added with assets.add) and Replace Image; the other actions arrive in later steps, so for
// now each one only answers whether it would have run.
import type { ComposeDeleteResult, ComposeParams, ComposeResult } from '@sage/app-core/build-protocol';
import type { EditOp, EditResult } from '@sage/app-core/edit-protocol';
import type { AppState } from '../../shared/state.ts';
import type { ArrangeDirection, InsertKind } from '../../shared/commands/build.ts';
import type { Store } from '../state/store.ts';
import { replaceEdit, type AddedImage } from './images.ts';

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
  /** Saves text being edited in place (its save may reload the canvas, so it runs before an insert). */
  saveText: () => Promise<void>;
  /** Selects the new object once the canvas reloads, with the caret in it for a text box; returns its cancel. */
  selectAfterReload: (id: string, text: boolean) => () => void;
  /** Applies a composed edit as one undo step (undefined when it failed; the error is shown). */
  apply: (op: EditOp) => Promise<EditResult | undefined>;
  /** Asks for an image and adds it to assets/ (undefined when cancelled; throws when refused). */
  chooseImage: (title: string) => Promise<AddedImage | undefined>;
}

export const PLAYING_STATUS = 'Pause the film to insert or change objects.';
export const NOT_EDITABLE_STATUS = 'Objects can be changed only on a paused, editable talk.';
export const TEXT_EDITING_STATUS = 'Finish editing the text before deleting the object.';
export const NO_SELECTION_STATUS = 'Select an object to delete.';
export const NO_BEAT_STATUS = 'Select a hold of the talk to insert at.';
export const NO_IMAGE_STATUS = 'Select an image to replace.';

/** The text a new text box starts with (selected, so typing replaces it). */
export const NEW_TEXT = 'Text';

type InsertParams = Extract<ComposeParams, { intent: 'insert' }>;
type InsertShape = Pick<InsertParams, 'kind' | 'head' | 'text' | 'src' | 'natural'>;

/** What talk.compose is asked for each Insert kind (a line is an arrow without heads). */
function insertShape(kind: InsertKind): InsertShape {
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
    return this.insertComposed(insertShape(kind), kind);
  }

  private async insertComposed(shape: InsertShape, label: string): Promise<boolean> {
    const beat = selectedBeat(this.opts.store.state);
    if (!beat) return this.refuse(NO_BEAT_STATUS);
    const root = await this.opts.activeRoot();
    let composed: ComposeResult;
    try {
      composed = await this.opts.composeInsert({ intent: 'insert', ...shape, beat, ...(root ? { root } : {}) });
      if (!composed.op || !composed.ids[0]) throw new Error('talk.compose returned no edit');
    } catch (e) {
      this.opts.store.set('error', `Could not insert ${/^[aeiou]/.test(label) ? 'an' : 'a'} ${label}: ${(e as Error).message}`);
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
  async arrange(_to: ArrangeDirection): Promise<boolean> { return this.ready(); }
  /** Inserts an image from the open dialog at its natural aspect (compose fits it to the stage). */
  async insertImage(): Promise<boolean> {
    if (!this.ready()) return false;
    await this.opts.saveText();
    if (!selectedBeat(this.opts.store.state)) return this.refuse(NO_BEAT_STATUS);
    const image = await this.pick('Insert Image');
    return image ? this.insertComposed({ kind: 'image', src: image.src, natural: image.natural }, 'image') : false;
  }
  /** Replaces the selected image's file, keeping its width, as one undo step. */
  async replaceImage(): Promise<boolean> {
    if (!this.ready()) return false;
    const before = this.opts.store.state.editing.selection;
    if (before?.tag !== 'img') return this.refuse(NO_IMAGE_STATUS);
    const image = await this.pick('Replace Image');
    if (!image || !this.ready()) return false;
    // The dialog is modal but the canvas is not: the image may have been resized or removed meanwhile.
    const o = this.opts.store.state.editing.selection;
    if (o?.tag !== 'img' || o.id !== before.id) return this.refuse(NO_IMAGE_STATUS);
    return !!(await this.opts.apply(replaceEdit(o.id, o.width, image)));
  }
  async cut(): Promise<boolean> { return this.ready(); }
  // Copying changes nothing, so the step that implements it may want a lighter gate
  // (a selection and not playing) than the editable check the mutating actions need.
  async copy(): Promise<boolean> { return this.ready(); }
  async paste(): Promise<boolean> { return this.ready(); }

  /** The chosen image in assets/, or undefined when cancelled or refused (the error is shown). */
  private async pick(title: string): Promise<AddedImage | undefined> {
    try {
      return await this.opts.chooseImage(title);
    } catch (e) {
      this.opts.store.set('error', `Could not add the image: ${(e as Error).message}`);
      return undefined;
    }
  }

  private refuse(status: string): false {
    this.opts.store.set('status', status);
    return false;
  }
}
