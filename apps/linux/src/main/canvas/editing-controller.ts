// Editing (TalkWindowModel+Editing.swift): the overlay's messages, the edits it and the
// inspector ask for, the format bar, undo and redo, and changes made by others. There is no
// edit mode: on a beat-format talk the canvas is editable whenever the film is paused, never
// while presenting. Every edit goes to the sidecar at once (talk.edit), which rebuilds; an edit
// the canvas made itself is already on screen, so its rebuild does not reload the canvas.
import { EditSession, editServiceFor } from '@sage/app-core/edit-session';
import { MAX_BATCH_OPS, editOpElementId, editOpTitle, type EditOp, type EditResult, type LeafEditOp } from '@sage/app-core/edit-protocol';
import { canvasMessageEditOp, canvasMessageNeedsReload, describeCanvasObject, parseCanvasMessage, type CanvasFormat, type CanvasMessage } from '@sage/app-core/inspector-canvas';
import { SpineSnapshot } from '@sage/app-core/inspector';
import { loadSpine } from '@sage/app-core/spine-file';
import { holdFromWire, type TalkFolder } from '@sage/app-core/talk-folder';
import type { BuiltParams, ChangedParams } from '@sage/app-core/sidecar-protocol';
import { emptyEditing, selectedIds, type AppState, type EditingState, type SelectionItem } from '../../shared/state.ts';
import type { Store } from '../state/store.ts';
import type { SidecarHost } from '../sidecar/sidecar-host.ts';
import type { OpenedFilm, TalkHooks } from '../talk/talk-controller.ts';
import type { CanvasBridge, RerouteChange } from './canvas-bridge.ts';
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
/** The style keys that move, size or turn an element, so its connectors follow. */
const GEOMETRY_KEYS = ['left', 'top', 'width', 'height', 'rotate'] as const;

const stepsOf = (op: EditOp): LeafEditOp[] => (op.op === 'batch' ? op.args.ops : [op]);

/**
 * The id'd setStyle steps of op that change geometry (an address cannot enter a batch). None for an
 * edit that already carries setSvgAttrs: a canvas move or resize rerouted its connectors itself.
 */
function geometryChanges(op: EditOp): RerouteChange[] {
  const steps = stepsOf(op);
  if (steps.some((s) => s.op === 'setSvgAttrs')) return [];
  return steps.flatMap((s) => (s.op === 'setStyle' && !s.args.id.includes('>') && GEOMETRY_KEYS.some((k) => k in s.args.style)
    ? [{ id: s.args.id, style: s.args.style }] : []));
}

/** The canvas's items as EditingState.multi: a set only when two or more are selected. */
const multiOf = (items: readonly SelectionItem[]): readonly SelectionItem[] => (items.length > 1 ? items : []);

export class EditingController implements CanvasListener, TalkHooks {
  readonly edits = new EditSession();
  private spine: SpineSnapshot | undefined;
  private spineBeforeExternal: SpineSnapshot | undefined;
  private root: string | undefined;
  private canvasEditsInFlight = 0;
  /** Settles once the latest edit, undo or redo has been handed to the EditSession. */
  private handoff: Promise<void> = Promise.resolve();
  private textFieldFocused = false;
  private colorTimer: NodeJS.Timeout | undefined;
  private suspended = false;
  private suspendGeneration = 0;
  private spineListener: ((spine: SpineSnapshot | undefined) => void) | undefined;
  private deleteListener: ((ids: readonly string[]) => void) | undefined;
  /** The object an insert made, selected (with the caret for text) once the reload shows it. */
  private pendingSelection: { id: string; text: boolean } | undefined;
  /** Counts the page's select and selection messages, so an older answer never overwrites a newer one. */
  private selectionGeneration = 0;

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

  /** Hears the overlay's Delete or Backspace on the selection, with every selected id (the build feature deletes them). */
  onDelete(listener: (ids: readonly string[]) => void): void {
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

  rebuilt(_b: BuiltParams): void {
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
    this.pendingSelection = undefined;
    this.edits.reset();
    this.canvasEditsInFlight = 0;
    this.spineBeforeExternal = undefined;
    this.opts.store.update((s) => ({ ...s, editing: { ...emptyEditing, canEdit: s.editing.canEdit } }));
  }

  ownsRebuild(): boolean {
    return this.canvasEditsInFlight > 0;
  }

  /** (Re-)enables the overlay after a load and restores the selection without reporting it. */
  booted(bridge: CanvasBridge): void {
    void this.restore(bridge);
  }

  /** Selects `id` when the next load boots (an inserted object is on the page only then); returns its cancel. */
  selectAfterReload(id: string, text: boolean): () => void {
    const pending = { id, text };
    this.pendingSelection = pending;
    return () => { if (this.pendingSelection === pending) this.pendingSelection = undefined; };
  }

  private async restore(bridge: CanvasBridge): Promise<void> {
    // The next boot uses up the pending selection even when it cannot select, so it never goes stale.
    const pending = this.pendingSelection;
    this.pendingSelection = undefined;
    if (!this.state.canEdit || this.suspended) return;
    const src = this.opts.script();
    if (!src) { this.opts.store.set('status', 'The editing overlay (canvas.js) was not found.'); return; }
    const ids = pending ? [pending.id] : this.restoreIds();
    this.patch({ textEditing: null, textState: null }); // a reload ends text editing
    const obj = await bridge.enable(src, ids.length === 1 ? ids[0]! : null);
    if (!ids.length || this.suspended) return;
    if (ids.length > 1) { await this.restoreSet(bridge, ids); return; }
    this.patch({ selection: obj, multi: [] });
    if (pending?.text && obj?.id === pending.id) await bridge.beginText(pending.id);
  }

  /** The ids to reselect after a reload: the set with its primary first, else the one selection. */
  private restoreIds(): string[] {
    const s = this.state, primary = s.selection?.id;
    const ids = selectedIds(s);
    return primary && ids.includes(primary) ? [primary, ...ids.filter((i) => i !== primary)] : ids;
  }

  /** Reselects the set silently; members gone from the page drop out (one left is a plain selection). */
  private async restoreSet(bridge: CanvasBridge, ids: readonly string[]): Promise<void> {
    const generation = ++this.selectionGeneration;
    const r = await bridge.selectMany(ids, true);
    if (this.suspended || generation !== this.selectionGeneration) return; // a newer selection won
    this.patch({ selection: r?.object ?? null, multi: multiOf(r?.items ?? []) });
  }

  canvasMessage(raw: Record<string, unknown>): void {
    const msg = parseCanvasMessage(raw);
    if (msg) this.handle(msg);
  }

  private handle(msg: CanvasMessage): void {
    const s = this.state;
    if (msg.type === 'rotate' && !this.canRotate(msg.id)) { this.opts.canvas.reload(); return; } // drop its preview
    switch (msg.type) {
      case 'select': {
        this.selectionGeneration += 1;
        const obj = msg.object ?? null;
        this.patch(obj?.id !== s.textEditing ? { selection: obj, multi: [], textEditing: null, textState: null } : { selection: obj, multi: [] });
        return;
      }
      case 'selection':
        void this.adoptPageSelection(msg.ids);
        return;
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
        if (s.selection?.id === msg.id) this.deleteListener?.(selectedIds(s));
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

  /** Only a turn of the one selected, rotatable object is believed (the same trust as delete). */
  private canRotate(id: string): boolean {
    const s = this.state;
    return s.selection?.id === id && s.selection.rotatable === true && s.multi.length === 0;
  }

  /** The page selected a set (or cleared it): its primary and members' boxes are asked for. */
  private async adoptPageSelection(ids: readonly string[]): Promise<void> {
    const generation = ++this.selectionGeneration;
    if (ids.length < 2) { this.patch({ multi: [] }); return; }
    const r = await this.bridge?.selected();
    if (!r || generation !== this.selectionGeneration) return;
    this.patch({ selection: r.object, multi: multiOf(r.items), textEditing: null, textState: null });
  }

  // --- applying edits ----------------------------------------------------------------

  /** An edit from the inspector or a menu; the canvas reloads when the rebuild arrives. */
  apply(op: EditOp): Promise<EditResult | undefined> {
    return this.applyNow(op, false);
  }

  /** `fromCanvas`: the canvas already shows this change, so its rebuild does not reload it. */
  async applyNow(op: EditOp, fromCanvas: boolean): Promise<EditResult | undefined> {
    const { performed, dropped } = await this.handOff(op, fromCanvas);
    const r = await performed;
    if (r && dropped && fromCanvas) this.opts.canvas.reload(); // the page shows reroutes the edit left out
    return r;
  }

  /** Saves canvas text, adds the reroutes and hands the edit to the EditSession, in call order. */
  private async handOff(op: EditOp, fromCanvas: boolean): Promise<{ performed: Promise<EditResult | undefined>; dropped: boolean }> {
    const release = await this.turn();
    try {
      await this.saveCanvasText();
      const { op: next, dropped } = await this.withReroute(op);
      return { performed: this.perform(next, fromCanvas), dropped };
    } finally { release(); }
  }

  /**
   * Waits until every earlier edit, undo and redo has reached the EditSession (the page RPCs
   * before it must not reorder them); the caller releases the next once its own has.
   */
  private async turn(): Promise<() => void> {
    const previous = this.handoff;
    let release: () => void = () => {};
    this.handoff = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    return release;
  }

  /**
   * A geometry edit with each attached connector's new d, as one batch so one undo takes them all
   * back; the edit itself when nothing reroutes, or (dropped) when the page's answer was bad or the
   * batch would pass MAX_BATCH_OPS.
   */
  private async withReroute(op: EditOp): Promise<{ op: EditOp; dropped: boolean }> {
    const changes = geometryChanges(op);
    if (!changes.length || !this.bridge) return { op, dropped: false };
    const wires = await this.bridge.rerouteFor(changes);
    const steps = stepsOf(op);
    if (!wires || steps.length + wires.length > MAX_BATCH_OPS) return { op, dropped: true };
    if (!wires.length) return { op, dropped: false };
    const reroutes = wires.map((w): LeafEditOp => ({ op: 'setSvgAttrs', args: { id: w.id, attrs: { d: w.d } } }));
    return { op: { op: 'batch', args: { title: editOpTitle(op), ops: [...steps, ...reroutes] } }, dropped: false };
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
    if (fromCanvas && this.bridge) await this.refreshSelection(this.bridge);
    return r;
  }

  /** No reload brings the selection's new boxes: read them back for the inspector (a set through items()). */
  private async refreshSelection(bridge: CanvasBridge): Promise<void> {
    const sel = this.state.selection?.id;
    if (!sel) return;
    if (this.state.multi.length) {
      const items = await bridge.items();
      const s = this.state;
      if (items.length && s.selection?.id === sel && s.multi.length) {
        this.patch({ multi: multiOf(items), selection: items.find((i) => i.id === sel) ?? s.selection });
      }
      return;
    }
    const fresh = await bridge.select(sel, true);
    if (fresh && fresh.id === this.state.selection?.id) this.patch({ selection: fresh });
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
    const { performed } = await this.stepHandOff(redo);
    if (!performed) return;
    const r = await performed;
    if (!r && this.edits.lastError) this.opts.store.set('error', this.edits.lastError);
  }

  /** After earlier edits reach the EditSession: a native undo (done here), else the talk's, handed to it. */
  private async stepHandOff(redo: boolean): Promise<{ performed?: Promise<EditResult | undefined> }> {
    const release = await this.turn();
    try {
      const field = this.opts.textFieldFocused ? await this.opts.textFieldFocused() : this.textFieldFocused;
      if (field) { await this.opts.nativeUndo('window', redo); return {}; }
      if (this.state.textEditing !== null) { await this.opts.nativeUndo('canvas', redo); return {}; }
      return { performed: redo ? this.edits.redo() : this.edits.undo() };
    } finally { release(); }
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
    this.selectionGeneration += 1;
    this.patch({ selection: await this.bridge.select(id, true), multi: [] });
  }

  /** Selects the objects as one set (the first is the primary); fewer than two is a plain selection. */
  async selectMany(ids: readonly string[]): Promise<void> {
    if (!this.state.canEdit || !this.bridge) return;
    const generation = ++this.selectionGeneration;
    const r = await this.bridge.selectMany(ids, true);
    if (r && generation === this.selectionGeneration) this.patch({ selection: r.object, multi: multiOf(r.items) });
  }

  /** The ids an action on the selection acts on: the set's members, else the one selected object. */
  selectedIds(): string[] { return selectedIds(this.state); }

  // --- presenting --------------------------------------------------------------------

  /** Presenting never shows the overlay: save text being edited, then take it away. */
  async suspend(): Promise<void> {
    this.suspended = true;
    const generation = ++this.suspendGeneration;
    await this.saveCanvasText();
    // Presenting may have ended while the text was being saved: then the overlay stays.
    if (generation !== this.suspendGeneration || !this.suspended) return;
    this.bridge?.disable();
    this.patch({ selection: null, multi: [], textEditing: null, textState: null });
  }

  /** Presenting ended: the overlay comes back. */
  resume(): void {
    this.suspended = false;
    this.suspendGeneration += 1;
    if (this.bridge) void this.restore(this.bridge);
  }
}
