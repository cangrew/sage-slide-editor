// Direct building (insert, delete, duplicate, arrange, images, the object clipboard). Every action
// first checks that the canvas is editable now. Delete runs (talk.compose, then talk.edit as one
// undo step), as do Insert (talk.compose insert at the selected hold's beat), Duplicate and Paste
// (talk.compose duplicate), Cut (talk.element, Delete, then the clipboard) and Arrange (stackPlan
// over the siblings the canvas reports); the other actions arrive in later steps, so
// for now each one only answers whether it would have run.
import type { ComposeDeleteResult, ComposeParams, ComposeResult, ElementResult } from '@sage/app-core/build-protocol';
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
export const NO_ID_STATUS = 'Give the object an id to copy or duplicate it.';
export const TEXT_DUPLICATE_STATUS = 'Finish editing the text before duplicating the object.';
export const NO_SCENE_STATUS = 'Show a scene to paste into.';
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

/** What talk.compose is asked for each Insert kind (a line is an arrow without heads). */
function insertShape(kind: InsertKind): Pick<InsertParams, 'kind' | 'head' | 'text'> {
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
    if (id === null) return;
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
    const beat = selectedBeat(this.opts.store.state);
    if (!beat) return this.refuse(NO_BEAT_STATUS);
    const root = await this.opts.activeRoot();
    const shape = insertShape(kind);
    const what = `insert ${aKind(kind)}`;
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
  async insertImage(): Promise<boolean> { return this.ready(); }
  async replaceImage(): Promise<boolean> { return this.ready(); }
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
    if (!clip) return false;
    await this.opts.saveText();
    // clip.root may be a scene the canvas does not show (or another talk's), so no fallback to it.
    const root = await this.opts.activeRoot();
    if (!root) return this.refuse(NO_SCENE_STATUS);
    return this.place('paste', false, () => this.opts.composeDuplicate({ intent: 'duplicate', html: clip.html, root }));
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

  private refuse(status: string): false {
    this.opts.store.set('status', status);
    return false;
  }
}
