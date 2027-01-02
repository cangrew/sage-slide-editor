// Editing (TalkWindowModel+Editing.swift): the overlay's messages, the edits it and the
// inspector ask for, the format bar, undo and redo, and changes made by others. There is no
// edit mode: on a beat-format talk the canvas is editable whenever the film is paused, never
// while presenting. Every edit goes to the sidecar at once (talk.edit), which rebuilds; an edit
// the canvas made itself is already on screen, so its rebuild does not reload the canvas.
import { EditSession, editServiceFor } from '@sage/app-core/edit-session';
import { editOpElementId, type EditOp, type EditResult } from '@sage/app-core/edit-protocol';
import { canvasMessageEditOp, canvasMessageNeedsReload, describeCanvasObject, parseCanvasMessage, type CanvasFormat, type CanvasMessage } from '@sage/app-core/inspector-canvas';
import { SpineSnapshot } from '@sage/app-core/inspector';
import { loadSpine } from '@sage/app-core/spine-file';
import { holdFromWire, type TalkFolder } from '@sage/app-core/talk-folder';
import type { BuiltParams, ChangedParams } from '@sage/app-core/sidecar-protocol';
import { emptyEditing, type AppState, type EditingState } from '../../shared/state.ts';
import type { Store } from '../state/store.ts';
import type { SidecarHost } from '../sidecar/sidecar-host.ts';
import type { OpenedFilm, TalkHooks } from '../talk/talk-controller.ts';
import type { CanvasBridge } from './canvas-bridge.ts';
import type { CanvasController, CanvasListener } from './canvas-controller.ts';

export interface EditingOptions {
  store: Store<AppState>;
  sidecar: SidecarHost;
  canvas: CanvasController;
  /** The overlay's source (canvas.js), read when it is injected. */
  script: () => string | undefined;
  /** Undo and redo in a web contents' own editing history (text fields, canvas text). */
  nativeUndo: (target: 'window' | 'canvas', redo: boolean) => Promise<void> | void;
  /** Whether a text field in the talk window has the focus right now (asked at undo time). */
  textFieldFocused?: () => Promise<boolean>;
}

const COLOR_DEBOUNCE_MS = 250;
/** Shown when a new part's text cannot take the caret (the canvas does not edit SVG text in place yet). */
export const SVG_TEXT_STATUS = 'The new text is selected. Text in a drawing cannot be edited in place yet.';

export class EditingController implements CanvasListener, TalkHooks {
  readonly edits = new EditSession();
  private spine: SpineSnapshot | undefined;
  private spineBeforeExternal: SpineSnapshot | undefined;
  private root: string | undefined;
  private canvasEditsInFlight = 0;
  private textFieldFocused = false;
  private colorTimer: NodeJS.Timeout | undefined;
  private suspended = false;
  private suspendGeneration = 0;
  private spineListener: ((spine: SpineSnapshot | undefined) => void) | undefined;
  private deleteListener: ((id: string) => void) | undefined;
  /** A part to select in its drawing when the canvas next reloads (an insert's rebuild). */
  private pendingSelect: { id: string; scope: string; editText: boolean } | undefined;
  /** False when the last rebuild was a canvas edit's, which the canvas does not reload. */
  private lastRebuildReloaded = true;

  constructor(private readonly opts: EditingOptions) {
    this.edits.subscribe((e) => this.patch({
      canUndo: e.undoStack.length > 0, canRedo: e.redoStack.length > 0,
      undoTitle: this.edits.undoTitle, redoTitle: this.edits.redoTitle, busy: e.busy,
    }));
    this.edits.onApplied = (r) => this.applied(r);
  }

  private get state(): EditingState { return this.opts.store.state.editing; }
  private patch(p: Partial<EditingState>): void { this.opts.store.patch('editing', p); }
  private get bridge(): CanvasBridge | undefined { return this.opts.canvas.overlay; }

  /** The canvas takes clicks and keys for editing now. */
  get editable(): boolean {
    const s = this.opts.store.state;
    return s.editing.canEdit && !s.playback.playing && !this.suspended;
  }

  get currentSpine(): SpineSnapshot | undefined { return this.spine; }

  /** Hears every new spine (talk.json read again after an open, an edit or a rebuild). */
  onSpine(listener: (spine: SpineSnapshot | undefined) => void): void {
    this.spineListener = listener;
    listener(this.spine);
  }

  /** Hears the overlay's Delete or Backspace on the selected object (the build feature deletes it). */
  onDelete(listener: (id: string) => void): void {
    this.deleteListener = listener;
  }

  private setSpine(spine: SpineSnapshot | undefined): void {
    if (spine === this.spine) return;
    this.spine = spine;
    this.spineListener?.(spine);
  }

  // --- talk hooks --------------------------------------------------------------------

  opened(_t: TalkFolder, film: OpenedFilm): void {
    const client = this.opts.sidecar.current?.client;
    this.edits.service = !film.readOnly && client ? editServiceFor(client) : undefined;
    this.root = film.readOnly ? undefined : film.root;
    this.setSpine(this.root ? loadSpine(this.root) : undefined);
  }

  closed(): void {
    this.edits.service = undefined;
    this.root = undefined;
    this.setSpine(undefined);
  }

  rebuilt(b: BuiltParams): void {
    this.lastRebuildReloaded = !(b.trigger === 'edit' && this.ownsRebuild());
    this.reloadSpine();
  }

  /** Someone else changed the talk: the undo history no longer applies, and touched beats get a badge. */
  changedExternally(c: ChangedParams): void {
    this.edits.externalChange();
    if (!this.spine) return;
    this.addChanged(this.spine.beatsTouching(c.paths));
    if (c.paths.includes('talk.json')) this.spineBeforeExternal = this.spine;
  }

  // --- canvas listener ---------------------------------------------------------------

  reset(): void {
    this.edits.reset();
    this.canvasEditsInFlight = 0;
    this.spineBeforeExternal = undefined;
    this.pendingSelect = undefined; // a new film: a part an earlier insert waited for is gone
    this.opts.store.update((s) => ({ ...s, editing: { ...emptyEditing, canEdit: s.editing.canEdit } }));
  }

  ownsRebuild(): boolean {
    return this.canvasEditsInFlight > 0;
  }

  /** (Re-)enables the overlay after a load and restores the selection without reporting it. */
  booted(bridge: CanvasBridge): void {
    void this.restore(bridge);
  }

  private async restore(bridge: CanvasBridge): Promise<void> {
    const pending = this.pendingSelect;
    this.pendingSelect = undefined; // this reload's only: a later one must not take the selection
    if (!this.state.canEdit || this.suspended) return;
    const src = this.opts.script();
    if (!src) { this.opts.store.set('status', 'The editing overlay (canvas.js) was not found.'); return; }
    const id = pending?.id ?? this.state.selection?.id ?? null;
    const scope = pending?.scope ?? this.state.scope;
    this.patch({ scope: null, textEditing: null, textState: null }); // a reload ends text editing
    const picked = await bridge.enable(src, id, scope); // and re-enters the drawing
    if (id !== null && !this.suspended) this.patch({ selection: picked?.object ?? null, scope: picked?.scope ?? null });
    if (pending?.editText && picked?.object?.id === pending.id) await this.beginText(bridge, pending.id);
  }

  private async beginText(bridge: CanvasBridge, id: string): Promise<void> {
    if (!(await bridge.beginText(id))) this.opts.store.set('status', SVG_TEXT_STATUS);
  }

  canvasMessage(raw: Record<string, unknown>): void {
    const msg = parseCanvasMessage(raw);
    if (msg) this.handle(msg);
  }

  private handle(msg: CanvasMessage): void {
    const s = this.state;
    switch (msg.type) {
      case 'select': {
        const obj = msg.object ?? null, scope = msg.scope ?? null;
        this.patch(obj?.id !== s.textEditing ? { selection: obj, scope, textEditing: null, textState: null } : { selection: obj, scope });
        return;
      }
      case 'rect':
        if (s.selection?.id === msg.id) this.patch({ selection: { ...s.selection, rect: msg.rect } });
        return;
      case 'editing':
        this.patch(msg.id === undefined ? { textEditing: null, textState: null } : { textEditing: msg.id });
        return;
      case 'format':
        if (msg.state.id === s.textEditing) this.patch({ textState: msg.state });
        return;
      case 'playing':
        this.opts.store.patch('playback', { playing: msg.playing });
        return;
      case 'delete':
        // Only a delete of the object selected here is believed, so a stale or mismatched id is
        // dropped. Talk JS can still post a select first, as it can post moves and text edits:
        // the delete is one undo step, the same trust as those.
        if (s.selection?.id === msg.id) this.deleteListener?.(msg.id);
        return;
      case 'rebind':
        this.opts.canvas.reload();
        return;
      case 'refused':
        this.opts.store.set('status', `${describeCanvasObject(msg.id)} holds other blocks: click it again to select the text inside, or double-click the text.`);
        return;
      default: {
        const op = canvasMessageEditOp(msg);
        if (op) void this.applyNow(op, !canvasMessageNeedsReload(msg));
      }
    }
  }

  // --- applying edits ----------------------------------------------------------------

  /** An edit from the inspector or a menu; the canvas reloads when the rebuild arrives. */
  apply(op: EditOp): Promise<EditResult | undefined> {
    return this.applyNow(op, false);
  }

  /** `fromCanvas`: the canvas already shows this change, so its rebuild does not reload it. */
  async applyNow(op: EditOp, fromCanvas: boolean): Promise<EditResult | undefined> {
    await this.saveCanvasText();
    return this.perform(op, fromCanvas);
  }

  private async perform(op: EditOp, fromCanvas: boolean): Promise<EditResult | undefined> {
    if (fromCanvas) this.canvasEditsInFlight += 1;
    let r: EditResult | undefined;
    try { r = await this.edits.perform(op); } finally { if (fromCanvas) this.canvasEditsInFlight -= 1; }
    if (!r) {
      const e = this.edits.lastError;
      if (e) { this.opts.store.set('error', e); this.opts.canvas.reload(); } // drop the overlay's optimistic change
      return undefined;
    }
    await this.adoptAssigned(op, r);
    // No reload brings the selection's new box: read it back for the inspector.
    const sel = this.state.selection?.id;
    if (fromCanvas && sel && this.bridge) {
      const fresh = await this.bridge.select(sel, true);
      if (fresh && fresh.id === this.state.selection?.id) this.patch({ selection: fresh });
    }
    return r;
  }

  /** The edit gave an element without an id one: the page's element takes it, the selection follows. */
  private async adoptAssigned(op: EditOp, r: EditResult): Promise<void> {
    const assigned = r.assigned, old = editOpElementId(op);
    if (!assigned || !old || old === assigned) return;
    await this.bridge?.adopt(old, assigned);
    const s = this.state;
    this.patch({
      ...(s.selection?.id === old ? { selection: { ...s.selection, id: assigned } } : {}),
      ...(s.textEditing === old ? { textEditing: assigned } : {}),
    });
  }

  /** Text being edited in place is saved before any other edit (whose rebuild would lose it). */
  async saveCanvasText(): Promise<void> {
    if (this.state.textEditing === null || !this.bridge) return;
    const msg = await this.bridge.takeText();
    this.patch({ textEditing: null, textState: null });
    const op = msg ? canvasMessageEditOp(msg) : undefined;
    if (msg && op) await this.perform(op, !canvasMessageNeedsReload(msg));
  }

  private applied(r: EditResult): void {
    const store = this.opts.store;
    const firstError = r.diagnostics.find((d) => d.severity === 'error')?.message ?? 'see diagnostics';
    store.update((s) => ({
      ...s,
      error: r.ok ? null : `Build failed after the edit: ${firstError}`,
      document: r.holds ? { ...s.document, holds: r.holds.map(holdFromWire) } : s.document,
      status: r.stretch && r.stretch.skipped.length
        ? `Stretched ${r.stretch.stretched} calls; ${r.stretch.skipped.length} left alone (computed times or helpers)`
        : s.status,
    }));
    this.reloadSpine();
  }

  private reloadSpine(): void {
    if (!this.root) return;
    const fresh = loadSpine(this.root);
    if (fresh && this.spineBeforeExternal) {
      this.addChanged(SpineSnapshot.changedBeats(this.spineBeforeExternal, fresh));
      this.spineBeforeExternal = undefined;
    }
    this.setSpine(fresh ?? this.spine);
  }

  private addChanged(beats: ReadonlySet<string>): void {
    if (!beats.size) return;
    const next = [...new Set([...this.state.changedBeats, ...beats])];
    if (next.length !== this.state.changedBeats.length) this.patch({ changedBeats: next });
  }

  // --- undo, redo --------------------------------------------------------------------

  setTextFieldFocused(focused: boolean): void { this.textFieldFocused = focused; }

  /** A focused text field keeps its own undo; canvas text with the caret has the page's; else the talk's. */
  async undo(): Promise<void> { await this.step(false); }
  async redo(): Promise<void> { await this.step(true); }

  private async step(redo: boolean): Promise<void> {
    const field = this.opts.textFieldFocused ? await this.opts.textFieldFocused() : this.textFieldFocused;
    if (field) { await this.opts.nativeUndo('window', redo); return; }
    if (this.state.textEditing !== null) { await this.opts.nativeUndo('canvas', redo); return; }
    const r = redo ? await this.edits.redo() : await this.edits.undo();
    if (!r && this.edits.lastError) this.opts.store.set('error', this.edits.lastError);
  }

  // --- format bar, selection ---------------------------------------------------------

  /** The object the format bar and the inspector's text controls act on. */
  get formatTarget(): boolean {
    const o = this.state.selection;
    return !!o && o.editable && this.state.canEdit && !this.suspended;
  }

  /** To the selected range while editing one, else the whole object (a `style` message). */
  async format(f: CanvasFormat): Promise<void> {
    if (!this.formatTarget || !this.bridge) return;
    if (f.kind === 'color') {
      // The colour input reports every change while dragging: apply the last in a quarter second.
      clearTimeout(this.colorTimer);
      this.colorTimer = setTimeout(() => { void this.bridge?.format(f); }, COLOR_DEBOUNCE_MS);
      return;
    }
    await this.bridge.format(f);
  }

  async selectObject(id: string | null): Promise<void> {
    if (!this.state.canEdit || !this.bridge) return;
    // The select is silent, so the scope it leaves (outside the drawing: none) comes back here.
    const picked = await this.bridge.pick(id, true);
    this.patch({ selection: picked?.object ?? null, scope: picked?.scope ?? null });
  }

  /**
   * Selects the part `id` in the drawing `scope`, and puts the caret in its text with `editText`.
   * A part an edit just inserted shows after the rebuild's reload, which then selects it.
   */
  async selectInScope(id: string, scope: string, editText: boolean): Promise<void> {
    this.pendingSelect = { id, scope, editText };
    const picked = await this.bridge?.pick(id, true, scope);
    if (picked?.object?.id !== id || this.pendingSelect?.id !== id) {
      // not on the page yet; a canvas edit in flight kept the insert's rebuild from reloading it
      if (!this.lastRebuildReloaded) this.opts.canvas.reload();
      return;
    }
    this.pendingSelect = undefined;
    this.patch({ selection: picked.object, scope: picked.scope });
    if (editText && this.bridge) await this.beginText(this.bridge, id);
  }

  /** Edit > Enter Drawing: the canvas posts the select (with its scope) when it enters. */
  async enterDrawing(): Promise<void> {
    if (!this.editable || this.state.textEditing !== null || !this.bridge) return;
    if (!(await this.bridge.enterDrawing())) this.opts.store.set('status', 'The selection is not a drawing.');
  }

  /** Edit > Leave Drawing: a selection outside the drawing gets no select message, so clear here too. */
  async leaveDrawing(): Promise<void> {
    if (!this.editable || this.state.scope === null || this.state.textEditing !== null || !this.bridge) return;
    await this.bridge.leaveDrawing();
    this.patch({ scope: null });
  }

  // --- presenting --------------------------------------------------------------------

  /** Presenting never shows the overlay: save text being edited, then take it away. */
  async suspend(): Promise<void> {
    this.suspended = true;
    const generation = ++this.suspendGeneration;
    await this.saveCanvasText();
    // Presenting may have ended while the text was being saved: then the overlay stays.
    if (generation !== this.suspendGeneration || !this.suspended) return;
    this.bridge?.disable();
    this.patch({ selection: null, scope: null, textEditing: null, textState: null });
  }

  /** Presenting ended: the overlay comes back. */
  resume(): void {
    this.suspended = false;
    this.suspendGeneration += 1;
    if (this.bridge) void this.restore(this.bridge);
  }
}
