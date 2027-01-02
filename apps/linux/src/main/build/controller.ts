// Direct building (insert, delete, duplicate, arrange, images, the object clipboard). Every action
// first checks that the canvas is editable now. Delete runs (talk.compose, then talk.edit as one
// undo step), as do Insert (talk.compose insert at the selected hold's beat, an image after its
// file is added with assets.add), Replace Image, Duplicate and Paste (talk.compose duplicate), Cut
// (talk.element, Delete, then the clipboard) and Arrange (stackPlan over the siblings the canvas
// reports); the other actions arrive in later steps, so for now each one only answers whether it
// would have run.
import type { AssetsAddParams, AssetsAddResult, ComposeDeleteResult, ComposeParams, ComposeResult, ElementResult } from '@sage/app-core/build-protocol';
import { MAX_BATCH_OPS, type EditOp, type EditResult } from '@sage/app-core/edit-protocol';
import type { CanvasBoxToolKind, CanvasPlaceBox, CanvasPlaceEnds, CanvasStackEntry } from '@sage/app-core/inspector-canvas';
import { stackPlan, type StackSibling } from '@sage/app-core/stack-plan';
import { selectedBeat, selectedIds, type AppState } from '../../shared/state.ts';
import type { ArrangeDirection, InsertKind } from '../../shared/commands/build.ts';
// A namespace import, so it sits beside a named ElementResult import of the same module.
import type * as BuildProtocol from '@sage/app-core/build-protocol';
import { SidecarError } from '@sage/app-core/sidecar-client';
import { ErrorCode } from '@sage/app-core/sidecar-protocol';
import type { Store } from '../state/store.ts';
import { addedImage, checkDrop, replaceEdit, DROP_REFUSED_STATUS, MAX_IMAGE_BYTES, type AddedImage } from './images.ts';
import type { ObjectClip, ObjectClipboard } from './clipboard.ts';

export interface BuildControllerOptions {
  store: Store<AppState>;
  /** The canvas takes edits now (an editable talk, paused, not suspended). */
  editable: () => boolean;
  /** talk.compose on the open talk's sidecar (throws when it refuses or no sidecar runs). */
  compose: (p: Extract<ComposeParams, { intent: 'delete' }>) => Promise<ComposeDeleteResult>;
  /** talk.compose for an insert (throws when it refuses, as in a chapter with no scene). */
  composeInsert: (p: Extract<ComposeParams, { intent: 'insert' }>) => Promise<ComposeResult>;
  /** talk.compose for a duplicate of ids, or a paste of html into a root. */
  composeDuplicate: (p: Extract<ComposeParams, { intent: 'duplicate' }>) => Promise<ComposeResult>;
  /** talk.element: the element's html, root and build steps (throws when it refuses). */
  element: (id: string) => Promise<ElementResult>;
  /** Where object Copy and Cut put the element, and Paste reads it. */
  clipboard: ObjectClipboard;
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
  /** Asks for an image and adds it to assets/ (undefined when cancelled; throws when refused). */
  chooseImage: (title: string) => Promise<AddedImage | undefined>;
  /**
   * assets.add on the open talk's sidecar, for a dropped or pasted image (throws when it refuses).
   * Optional so a controller built for other actions need not stub it; without it a drop is refused.
   */
  addAsset?: (p: AssetsAddParams) => Promise<AssetsAddResult>;
  /** The system clipboard's image as PNG bytes, or undefined when it holds none (or is absent). */
  systemImage?: () => Promise<Uint8Array | undefined>;
  /** Where an unexpected talk.element failure is reported. */
  log?: (text: string) => void;
}

/** The answers that only mean there is no element to read: no sidecar, no talk, not editable. */
const NO_ELEMENT_CODES: ReadonlySet<number> = new Set([ErrorCode.editFailed, ErrorCode.noTalkOpen, ErrorCode.notATalk, ErrorCode.unsupportedForKind]);
const isNoElement = (e: unknown): boolean =>
  e instanceof SidecarError && (e.detail.kind === 'notRunning' || NO_ELEMENT_CODES.has(e.rpcError?.code ?? 0));

export const PLAYING_STATUS = 'Pause the film to insert or change objects.';
export const NOT_EDITABLE_STATUS = 'Objects can be changed only on a paused, editable talk.';
export const TEXT_EDITING_STATUS = 'Finish editing the text before deleting the object.';
export const NO_SELECTION_STATUS = 'Select an object to delete.';
export const NO_OBJECT_STATUS = 'Select an object first.';
export const NO_BEAT_STATUS = 'Select a hold of the talk to insert at.';
export const NO_IMAGE_STATUS = 'Select an image to replace.';
export const NO_ID_STATUS = 'Give the object an id to copy or duplicate it.';
export const TEXT_DUPLICATE_STATUS = 'Finish editing the text before duplicating the object.';
export const NO_SCENE_STATUS = 'Show a scene to paste into.';
export const PASTE_TOO_LARGE_STATUS = 'The clipboard image was ignored: it is over 20 MB.';
export const BUSY_IMAGE_STATUS = 'An image is still being added; try again when it is in.';
export const NO_ASSETS_MESSAGE = 'adding images is not available here';
export const IMAGE_TOOL_STATUS = 'Use Insert Image to place an image for now.';
export const ONE_OBJECT_CLIP_STATUS = 'Cut and Copy take one object for now.';
/** A set larger than one batch can write is refused before composing. */
export const tooManyStatus = (verb: string): string => `Select at most ${MAX_BATCH_OPS} objects to ${verb} them.`;

/** The element id rule of talk.compose duplicate and talk.element (a canvas address such as `g1>div.t` fails it). */
const ELEMENT_ID = /^[A-Za-z_][A-Za-z0-9_-]{0,127}$/;
export const isElementId = (id: string): boolean => ELEMENT_ID.test(id);
export const NO_ARRANGE_SELECTION_STATUS = 'Select an object to arrange.';

/** The text a new text box starts with (selected, so typing replaces it). */
export const NEW_TEXT = 'Text';

type InsertParams = Extract<ComposeParams, { intent: 'insert' }>;
type InsertShape = Pick<InsertParams, 'kind' | 'head' | 'text' | 'src' | 'natural' | 'at'>;

/** What talk.compose is asked for each Insert kind (a line is an arrow without heads). */
function insertShape(kind: InsertKind): InsertShape {
  if (kind === 'line') return { kind: 'arrow', head: 'none' };
  return kind === 'text' ? { kind, text: NEW_TEXT } : { kind };
}

/** `a box`, `an ellipse`: the kind with its article, for error lines. */
const aKind = (kind: string): string => `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}`;

/** The refs named in the status line; the rest are counted. */
export const MAX_LISTED_JS_REFS = 3;

const describeRef = (r: ComposeDeleteResult['jsRefs'][number]) => `${r.beat} ${r.file} ${r.method}${r.sel === null ? '' : `(${r.sel})`}`;

/** `#a, #b`: the objects an action named; past MAX_LISTED_JS_REFS the rest are counted. */
export function describeIds(ids: readonly string[]): string {
  const listed = ids.slice(0, MAX_LISTED_JS_REFS).map((id) => `#${id}`).join(', ');
  return ids.length > MAX_LISTED_JS_REFS ? `${listed}, and ${ids.length - MAX_LISTED_JS_REFS} more` : listed;
}

/** The status after a delete whose element JS still animates (the motion files are left alone). */
export function jsRefsStatus(ids: readonly string[], refs: ComposeDeleteResult['jsRefs']): string | null {
  if (!refs.length) return null;
  const listed = refs.slice(0, MAX_LISTED_JS_REFS).map(describeRef).join(', ');
  const more = refs.length > MAX_LISTED_JS_REFS ? `, and ${refs.length - MAX_LISTED_JS_REFS} more` : '';
  return `Deleted ${describeIds(ids)}; JS still refers to ${ids.length > 1 ? 'them' : 'it'}: ${listed}${more}`;
}

/**
 * The canvas's siblings as stackPlan takes them. One without a key gets a placeholder so the plan
 * can still step over it by index; a placeholder that equals a real id is refused as a repeated id.
 */
export function stackSiblings(entries: readonly CanvasStackEntry[]): StackSibling[] {
  return entries.map((e, i) => ({ id: e.id ?? `(sibling ${i + 1})`, z: e.z, positioned: e.position !== 'static' }));
}

export class BuildController {
  /** A dropped or pasted image is being added, so another (talk JS can post drops) is refused. */
  private addingImage = false;
  /** Bumped by every element fetch: an answer for an older one is dropped. */
  private fetches = 0;

  constructor(private readonly opts: BuildControllerOptions) {}

  /**
   * Fetches talk.element into editing.element for each new selection, and again when the
   * document changes under the same one (an edit, undo, a rebuild, a reload); returns the unsubscribe.
   */
  watchSelection(): () => void {
    let last: string | null = null;
    let doc: AppState['document'] | null = null;
    return this.opts.store.subscribe((s) => {
      const id = s.editing.selection?.id ?? null;
      if (id === last && s.document === doc) return;
      const moved = id !== last;
      last = id;
      doc = s.document;
      void this.loadElement(id, !moved);
    });
  }

  /**
   * Reads `id` into editing.element, unless the selection moved on while it was asked. A refresh
   * keeps the old answer until the new one lands, so the sections do not blink on every edit.
   */
  async loadElement(id: string | null, refresh = false): Promise<void> {
    const fetch = ++this.fetches;
    if (!refresh) this.setElement(null);
    if (id === null || !this.opts.element) return;
    let result: BuildProtocol.ElementResult | null = null;
    let failure: unknown;
    try { result = await this.opts.element(id); } catch (e) { failure = e; }
    if (fetch !== this.fetches || this.opts.store.state.editing.selection?.id !== id) return;
    // An element the sidecar cannot read (an address without an id, no talk open) has no
    // element info: the sections that need it stay hidden. Only other failures are logged.
    if (failure !== undefined && !isNoElement(failure)) {
      this.opts.log?.(`build: talk.element ${id} failed: ${failure instanceof Error ? failure.message : String(failure)}`);
    }
    this.setElement(result);
  }

  private setElement(element: BuildProtocol.ElementResult | null): void {
    if (this.opts.store.state.editing.element !== element) this.opts.store.patch('editing', { element });
  }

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
    const what = `insert ${aKind(label)}`;
    return this.place(what, shape.kind === 'text', () => this.opts.composeInsert({ intent: 'insert', ...shape, beat, ...(root ? { root } : {}) }));
  }
  /**
   * Inserts `kind` where the armed tool drew it, in scene `root` at the selected hold's beat, as one
   * undo step. A zero box (a click) asks talk.compose for the kind's default size centred there.
   */
  async placeAt(kind: CanvasBoxToolKind, root: string, box: CanvasPlaceBox): Promise<boolean> {
    if (!this.ready()) return false;
    // An image needs a src, which only the Insert Image file dialog picks so far.
    if (kind === 'image') return this.refuse(IMAGE_TOOL_STATUS);
    await this.opts.saveText();
    const beat = selectedBeat(this.opts.store.state);
    if (!beat) return this.refuse(NO_BEAT_STATUS);
    const shape = insertShape(kind);
    const where = box.width && box.height
      ? { box: { x: box.left, y: box.top, w: box.width, h: box.height } }
      : { at: { x: box.left, y: box.top } };
    return this.place(`place ${aKind(kind)}`, kind === 'text', () => this.opts.composeInsert({ intent: 'insert', ...shape, beat, root, ...where }));
  }
  /**
   * Inserts an arrow from the drawn tail (x1, y1) to its head (x2, y2) in scene `root`, as one undo
   * step. A zero length (a click) asks talk.compose for its default arrow centred there.
   */
  async placeArrow(root: string, { x1, y1, x2, y2 }: CanvasPlaceEnds): Promise<boolean> {
    if (!this.ready()) return false;
    await this.opts.saveText();
    const beat = selectedBeat(this.opts.store.state);
    if (!beat) return this.refuse(NO_BEAT_STATUS);
    const ends = x1 === x2 && y1 === y2 ? { at: { x: x1, y: y1 } } : { from: { x: x1, y: y1 }, to: { x: x2, y: y2 } };
    return this.place('place an arrow', false, () => this.opts.composeInsert({ intent: 'insert', kind: 'arrow', beat, root, ...ends }));
  }
  /** Deletes `ids` (default: every selected object) and what they hold, with their build steps, as one undo step. */
  async delete(ids: readonly string[] = selectedIds(this.opts.store.state.editing)): Promise<boolean> {
    if (!this.ready()) return false;
    if (this.opts.store.state.editing.textEditing !== null) return this.refuse(TEXT_EDITING_STATUS);
    if (!ids.length) return this.refuse(NO_SELECTION_STATUS);
    if (ids.length > MAX_BATCH_OPS) return this.refuse(tooManyStatus('delete'));
    let composed: ComposeDeleteResult;
    try {
      composed = await this.opts.compose({ intent: 'delete', ids: [...ids] });
    } catch (e) {
      this.opts.store.set('error', `Could not delete ${describeIds(ids)}: ${(e as Error).message}`);
      return false;
    }
    if (!(await this.opts.apply(composed.op))) return false;
    const status = jsRefsStatus(ids, composed.jsRefs);
    if (status) this.opts.store.set('status', status);
    return true;
  }
  /** Duplicates the selection in its own scene, with its build steps, as one undo step, and selects the (first) copy. */
  async duplicate(): Promise<boolean> {
    if (!this.ready()) return false;
    // Ctrl+D with the caret in canvas text stays with the text, as Cut, Copy and Paste do.
    if (this.opts.store.state.editing.textEditing !== null) return this.refuse(TEXT_DUPLICATE_STATUS);
    const ids = selectedIds(this.opts.store.state.editing);
    if (!ids.length) return this.refuse(NO_OBJECT_STATUS);
    if (ids.length > MAX_BATCH_OPS) return this.refuse(tooManyStatus('duplicate'));
    if (!ids.every(isElementId)) return this.refuse(NO_ID_STATUS);
    return this.place(`duplicate ${describeIds(ids)}`, false, () => this.opts.composeDuplicate({ intent: 'duplicate', ids }));
  }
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
  /** Copies the selection, then deletes it (and its steps) as one undo step; a failed delete leaves the clipboard alone. */
  async cut(): Promise<boolean> {
    const id = this.ready() && this.selectedId();
    const clip = id && (await this.read(id));
    if (!id || !clip || !(await this.delete([id]))) return false;
    this.opts.clipboard.set(clip);
    return true;
  }
  /** Puts the selection's html, steps and root on the object clipboard; the talk is unchanged. */
  async copy(): Promise<boolean> {
    const id = this.ready() && this.selectedId();
    const clip = id && (await this.read(id));
    if (!clip) return false;
    this.opts.clipboard.set(clip);
    return true;
  }
  /**
   * Pastes the object clipboard into the shown scene as one undo step; an empty clipboard does nothing.
   * Only the html goes to compose duplicate (its intent takes no steps), so the sidecar copies build
   * steps only for ids still in the scene: after a Cut the pasted object has none.
   */
  async paste(): Promise<boolean> {
    if (!this.ready()) return false;
    const clip = this.opts.clipboard.get();
    if (!clip) return this.pasteImage();
    await this.opts.saveText();
    // clip.root may be a scene the canvas does not show (or another talk's), so no fallback to it.
    const root = await this.opts.activeRoot();
    if (!root) return this.refuse(NO_SCENE_STATUS);
    return this.place('paste', false, () => this.opts.composeDuplicate({ intent: 'duplicate', html: clip.html, root }));
  }

  /** Inserts an image dropped on the canvas, centred at the drop point, once main has checked the message. */
  async drop(raw: unknown): Promise<boolean> {
    if (!this.ready()) return false;
    const d = checkDrop(raw);
    if (!d) return this.refuse(DROP_REFUSED_STATUS);
    return this.insertBytes(d.name, d.data, d.at);
  }

  /** Paste with an empty object clipboard: the system clipboard's image, if any, as a PNG. */
  private async pasteImage(): Promise<boolean> {
    let png: Uint8Array | undefined;
    try {
      png = await this.opts.systemImage?.();
    } catch (e) {
      this.opts.store.set('error', `Could not read the clipboard: ${(e as Error).message}`);
      return false;
    }
    if (!png) return false;
    if (png.byteLength > MAX_IMAGE_BYTES) return this.refuse(PASTE_TOO_LARGE_STATUS);
    return this.insertBytes('pasted.png', Buffer.from(png).toString('base64'));
  }

  /** Adds an image's bytes with assets.add, then inserts it (at `at`, else centred) as one undo step. */
  private async insertBytes(name: string, data: string, at?: { x: number; y: number }): Promise<boolean> {
    if (this.addingImage) return this.refuse(BUSY_IMAGE_STATUS);
    this.addingImage = true;
    try {
      return await this.addAndInsert(name, data, at);
    } finally {
      this.addingImage = false;
    }
  }

  private async addAndInsert(name: string, data: string, at?: { x: number; y: number }): Promise<boolean> {
    await this.opts.saveText();
    if (!selectedBeat(this.opts.store.state)) return this.refuse(NO_BEAT_STATUS);
    let image: AddedImage;
    try {
      if (!this.opts.addAsset) throw new Error(NO_ASSETS_MESSAGE);
      image = addedImage(await this.opts.addAsset({ name, data }));
    } catch (e) {
      this.opts.store.set('error', `Could not add the image: ${(e as Error).message}`);
      return false;
    }
    if (!this.ready()) return false;
    return this.insertComposed({ kind: 'image', src: image.src, natural: image.natural, ...(at ? { at } : {}) }, 'image');
  }

  /** Composes a new object, applies it as one undo step and selects it once the canvas reloads. */
  private async place(what: string, text: boolean, composeNew: () => Promise<ComposeResult>): Promise<boolean> {
    let composed: ComposeResult;
    try {
      composed = await composeNew();
      if (!composed.op || !composed.ids[0]) throw new Error('talk.compose returned no edit');
    } catch (e) {
      this.opts.store.set('error', `Could not ${what}: ${(e as Error).message}`);
      return false;
    }
    // Play or a suspended overlay during the compose must still keep the edit out.
    if (!this.ready()) return false;
    const cancel = this.opts.selectAfterReload(composed.ids[0], text);
    if (await this.opts.apply(composed.op)) return true;
    cancel(); // the reload that drops the failed edit restores the previous selection
    return false;
  }

  /** The selection's element id, or false (with a status) when nothing, a set or only an address is selected. */
  private selectedId(): string | false {
    const id = this.opts.store.state.editing.selection?.id;
    if (!id) return this.refuse(NO_OBJECT_STATUS);
    if (selectedIds(this.opts.store.state.editing).length > 1) return this.refuse(ONE_OBJECT_CLIP_STATUS);
    return isElementId(id) ? id : this.refuse(NO_ID_STATUS);
  }

  /** What Copy keeps of `id`, from talk.element (null when it refuses; the error is shown). */
  private async read(id: string): Promise<ObjectClip | null> {
    try {
      const e = await this.opts.element(id);
      return { html: e.html, steps: e.builds, root: e.root };
    } catch (e) {
      this.opts.store.set('error', `Could not copy #${id}: ${(e as Error).message}`);
      return null;
    }
  }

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
