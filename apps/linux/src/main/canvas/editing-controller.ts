// Editing (TalkWindowModel+Editing.swift): the overlay's messages, the edits it and the
// inspector ask for, the format bar, undo and redo, and changes made by others. There is no
// edit mode: on a beat-format talk the canvas is editable whenever the film is paused, never
// while presenting. Every edit goes to the sidecar at once (talk.edit), which rebuilds; an edit
// the canvas made itself is already on screen, so its rebuild does not reload the canvas.
import { EditSession, editServiceFor } from '@sage/app-core/edit-session';
import { editOpElementId, type EditOp, type EditResult } from '@sage/app-core/edit-protocol';
import { canvasMessageEditOp, canvasMessageNeedsReload, canvasRefusalStatus, parseCanvasMessage, type CanvasFormat, type CanvasMessage, type CanvasToolKind } from '@sage/app-core/inspector-canvas';
import { SpineSnapshot } from '@sage/app-core/inspector';
import { loadSpine } from '@sage/app-core/spine-file';
import { holdFromWire, type TalkFolder } from '@sage/app-core/talk-folder';
import type { BuiltParams, ChangedParams } from '@sage/app-core/sidecar-protocol';
import { emptyEditing, selectedIds, type AppState, type EditingState, type SelectionItem } from '../../shared/state.ts';
import type { AnimationPreviewView } from '../../shared/state/animations.ts';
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
/** The sidecar's refusal code for an arrow whose markup was edited by hand. */
const ARROW_EDITED = 'arrow-edited';

/** A draw the armed tool finished: what to insert, in which scene, in which box. */
export type PlaceMessage = Extract<CanvasMessage, { type: 'place' }>;
/** A connector the connect tool drew, with an end on an element. */
export type ConnectMessage = Extract<CanvasMessage, { type: 'connect' }>;
export type ConvertMessage = Extract<CanvasMessage, { type: 'convert' }>;

export const NO_SCENE_STATUS = 'Draw inside a scene to place an object.';
export const BAD_CONNECT_ID_STATUS = "That element's id cannot hold a connector end.";

/** The canvas's items as EditingState.multi: a set only when two or more are selected. */
const multiOf = (items: readonly SelectionItem[]): readonly SelectionItem[] => (items.length > 1 ? items : []);

export const EDIT_POINTS_STATUS = 'Drag a point to move it, double-click a segment to add one, Delete removes the selected point; Escape or Done when finished.';
export const NOT_POINTS_STATUS = 'Select a path, polyline or polygon to edit its points.';
/** Status lines for the canvas's node mode refusals, by reason. */
const NODE_REFUSALS: Readonly<Record<string, string>> = {
  arc: 'Arc segments cannot be split or merged yet.',
  smooth: 'Smooth (S or T) segments cannot be split or merged yet.',
  'min-vertices': 'A shape keeps at least two points.',
};

export class EditingController implements CanvasListener, TalkHooks {
  readonly edits = new EditSession();
  private spine: SpineSnapshot | undefined;
  private spineBeforeExternal: SpineSnapshot | undefined;
  /** talk.json changed outside the app and has not been read again: the spine is out of date. */
  private talkChangeUnread = false;
  private root: string | undefined;
  private canvasEditsInFlight = 0;
  private textFieldFocused = false;
  private colorTimer: NodeJS.Timeout | undefined;
  private suspended = false;
  private suspendGeneration = 0;
  private spineListener: ((spine: SpineSnapshot | undefined) => void) | undefined;
  private deleteListener: ((ids: readonly string[]) => void) | undefined;
  private placeListener: ((place: PlaceMessage) => void) | undefined;
  private connectListener: ((connect: ConnectMessage) => void) | undefined;
  private dropListener: ((raw: Record<string, unknown>) => void) | undefined;
  private convertListener: ((convert: ConvertMessage) => void) | undefined;
  private menuListener: ((msg: Extract<CanvasMessage, { type: 'menu' }>) => void) | undefined;
  /** The object an insert made, selected (with the caret for text) once the reload shows it. */
  private pendingSelection: { id: string; text: boolean; ids?: readonly string[] } | undefined;
  /** Counts the page's select and selection messages, so an older answer never overwrites a newer one. */
  private selectionGeneration = 0;
  /** The preview the canvas's next 'playing' message is for. */
  private previewRequested: AnimationPreviewView | null = null;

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
  get spineStale(): boolean { return this.talkChangeUnread; }

  /** Hears every new spine (talk.json read again after an open, an edit or a rebuild). */
  onSpine(listener: (spine: SpineSnapshot | undefined) => void): void {
    this.spineListener = listener;
    listener(this.spine);
  }

  /** Hears the overlay's Delete or Backspace on the selection, with every selected id (the build feature deletes them). */
  onDelete(listener: (ids: readonly string[]) => void): void {
    this.deleteListener = listener;
  }

  /** Hears the overlay's image drops as they came, since the page runs talk JS (the build feature checks them). */
  onDrop(listener: (raw: Record<string, unknown>) => void): void {
    this.dropListener = listener;
  }

  /** Hears the overlay's right-click (the build feature checks it and shows its context menu). */
  onMenu(listener: (msg: Extract<CanvasMessage, { type: 'menu' }>) => void): void {
    this.menuListener = listener;
  }

  /** Hears a draw the armed tool finished (the build feature composes the insert). */
  onPlace(listener: (place: PlaceMessage) => void): void {
    this.placeListener = listener;
  }

  /** Hears a connector the connect tool drew (the diagram feature composes it). */
  onConnect(listener: (connect: ConnectMessage) => void): void {
    this.connectListener = listener;
  }

  /** Hears a free arrow's end dropped on an element (the diagram feature converts it). */
  onConvert(listener: (convert: ConvertMessage) => void): void {
    this.convertListener = listener;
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
    this.talkChangeUnread = false;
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
    if (c.paths.includes('talk.json')) this.talkChangeUnread = true;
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

  /** Names the preview about to start, for the canvas's 'playing' message. */
  expectPreview(p: AnimationPreviewView): void { this.previewRequested = p; }

  /** (Re-)enables the overlay after a load and restores the selection without reporting it. */
  booted(bridge: CanvasBridge): void {
    this.opts.store.patch('animations', { previewing: null }); // a reload ends any preview without a 'stopped'
    void this.restore(bridge);
  }

  /** Selects `id` (or the set `ids`, `id` first) when the next load boots (an inserted object is on the page only then); returns its cancel. */
  selectAfterReload(id: string, text: boolean, ids?: readonly string[]): () => void {
    const pending = { id, text, ids };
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
    const scope = this.state.scope;
    this.patch({ scope: null, nodes: null, textEditing: null, textState: null, tool: null }); // a reload ends text editing and the fresh page is disarmed
    const picked = await bridge.enable(src, ids.length === 1 ? ids[0]! : null, scope); // and re-enters the drawing
    const obj = picked?.object ?? null;
    if (!ids.length || this.suspended) return;
    // A pending set (a group or ungroup's members, its first id first) replaces the current
    // selection; when it cannot be selected, the single selection from enable stands.
    const set = pending?.ids && pending.ids.length > 1 ? await bridge.selectMany(pending.ids, true) : null;
    if (set) { this.patch({ selection: set.object, multi: multiOf(set.items) }); return; }
    if (ids.length > 1) { await this.restoreSet(bridge, ids, null); return; }
    this.patch({ selection: obj, multi: [], scope: picked?.scope ?? null });
    if (pending?.text && obj?.id === pending.id) await bridge.beginText(pending.id);
  }

  /** The ids to reselect after a reload: the set with its primary first, else the one selection. */
  private restoreIds(): string[] {
    const s = this.state, primary = s.selection?.id;
    const ids = selectedIds(s);
    return primary && ids.includes(primary) ? [primary, ...ids.filter((i) => i !== primary)] : ids;
  }

  /** Reselects the set silently; members gone from the page drop out (one left is a plain selection). */
  private async restoreSet(bridge: CanvasBridge, ids: readonly string[], fallback: SelectionItem | null): Promise<void> {
    const generation = ++this.selectionGeneration;
    const r = await bridge.selectMany(ids, true);
    if (this.suspended || generation !== this.selectionGeneration) return; // a newer selection won
    this.patch({ selection: r?.object ?? fallback, multi: multiOf(r?.items ?? []) });
  }

  canvasMessage(raw: Record<string, unknown>): void {
    if (raw.type === 'drop') { this.dropListener?.(raw); return; }
    const msg = parseCanvasMessage(raw);
    if (msg) this.handle(msg);
  }

  private handle(msg: CanvasMessage): void {
    const s = this.state;
    if (!this.believes(msg)) { this.opts.canvas.reload(); return; } // drop its preview
    switch (msg.type) {
      case 'select': {
        this.selectionGeneration += 1;
        const obj = msg.object ?? null, scope = msg.scope ?? null;
        this.patch(obj?.id !== s.textEditing ? { selection: obj, multi: [], scope, textEditing: null, textState: null } : { selection: obj, multi: [], scope });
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
      case 'tool':
        this.patch({ tool: msg.tool });
        return;
      case 'place':
        // Only a place with the tool armed here is believed, like delete above.
        if (s.tool !== msg.tool) return;
        this.patch({ tool: null }); // the overlay disarmed itself
        this.placeListener?.(msg);
        return;
      case 'connect':
        // A connect is one undoable edit, the same trust as a move; only the tool's draw posts it.
        this.patch({ tool: null }); // the overlay disarmed itself
        this.connectListener?.(msg);
        return;
      case 'placeRefused':
        this.patch({ tool: null }); // the overlay disarmed itself
        this.opts.store.set('status', NO_SCENE_STATUS);
        return;
      case 'menu':
        this.menuListener?.(msg);
        return;
      case 'arrow':
        // Like delete, only an endpoint drag of the object selected here is believed.
        if (s.selection?.id === msg.id) void this.editArrow(msg);
        return;
      case 'convert': // like arrow, believed only for the arrow selected here
        if (s.selection?.id === msg.id) this.convertListener?.(msg);
        return;
      case 'preview': // one channel carries both, in order, so a replaced preview's 'stopped' comes first
        this.opts.store.patch('animations', { previewing: msg.state === 'playing' ? this.previewRequested : null });
        return;
      case 'rebind':
        this.opts.canvas.reload();
        return;
      case 'nodes':
        // Like delete, node mode is believed only for the part selected here (ending it is always safe).
        if (msg.active && s.selection?.id !== msg.id) return;
        this.patch({ nodes: msg.active ? { id: msg.id, count: msg.count, selected: msg.selected } : null });
        if (!msg.active && this.opts.store.state.status === EDIT_POINTS_STATUS) this.opts.store.set('status', null); // the hint ends with node mode
        return;
      case 'refused':
        if (msg.reason === 'bad-id') return this.opts.store.set('status', BAD_CONNECT_ID_STATUS);
        // An own key only: the reason is any string the page posts, and 'constructor' is in every object.
        if (Object.hasOwn(NODE_REFUSALS, msg.reason)) { this.opts.store.set('status', NODE_REFUSALS[msg.reason]!); return; }
        this.opts.store.set('status', canvasRefusalStatus(msg.id, msg.reason));
        return;
      default: {
        const op = canvasMessageEditOp(msg);
        if (op) void this.applyNow(op, !canvasMessageNeedsReload(msg));
      }
    }
  }

  /**
   * Only a turn of the one selected, rotatable object, or a batch of selected objects, is believed
   * (the same trust as delete). A rotateMany turns a set; a resizeMany also carries an x-group's
   * unselected children, so it needs only one selected id.
   */
  private believes(msg: CanvasMessage): boolean {
    const s = this.state, selected = new Set(selectedIds(s));
    switch (msg.type) {
      case 'rotate': return s.selection?.id === msg.id && s.selection.rotatable === true && s.multi.length === 0;
      case 'moveMany': return msg.items.every((i) => selected.has(i.id));
      case 'rotateMany': return s.multi.length > 0 && msg.items.every((i) => selected.has(i.id));
      case 'resizeMany': return msg.items.some((i) => selected.has(i.id));
      default: return true;
    }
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

  /** An endpoint drag ended: one setArrow edit, whose rebuild reloads the canvas with the arrow still selected. */
  private async editArrow(msg: Extract<CanvasMessage, { type: 'arrow' }>): Promise<void> {
    const cancel = this.selectAfterReload(msg.id, false);
    await this.saveCanvasText();
    const r = await this.edits.perform({ op: 'setArrow', args: { id: msg.id, from: msg.from, to: msg.to } });
    if (r?.changed.length) return;
    cancel(); // nothing changed (no rebuild, so no reload uses it) or the edit failed
    if (r) return;
    // A refusal (a hand-edited arrow) is a reason for the status line, any other failure an
    // error, as for other edits; the reload drops the preview.
    const e = this.edits.lastError ?? 'The arrow could not be edited.';
    this.opts.store.set(this.edits.lastErrorCode === ARROW_EDITED ? 'status' : 'error', e);
    this.opts.canvas.reload();
  }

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
    if (fresh) this.talkChangeUnread = false;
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
    this.selectionGeneration += 1;
    // The select is silent, so the scope it leaves (outside the drawing: none) comes back here.
    const picked = await this.bridge.pick(id, true);
    this.patch({ selection: picked?.object ?? null, multi: [], scope: picked?.scope ?? null });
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

  /** Edit > Edit Points (on) or the Shape inspector's Done: node mode on the selected part. */
  async editPoints(on: boolean): Promise<void> {
    if (!this.editable || this.state.textEditing !== null || !this.bridge) return;
    const ok = await this.bridge.editPoints(on);
    if (on) this.opts.store.set('status', ok ? EDIT_POINTS_STATUS : NOT_POINTS_STATUS);
  }

  /** Selects the objects as one set (the first is the primary); fewer than two is a plain selection. */
  async selectMany(ids: readonly string[]): Promise<void> {
    if (!this.state.canEdit || !this.bridge) return;
    const generation = ++this.selectionGeneration;
    const r = await this.bridge.selectMany(ids, true);
    if (r && generation === this.selectionGeneration) this.patch({ selection: r.object, multi: multiOf(r.items) });
  }

  /** Arms a draw-to-place kind on the canvas (null disarms); nothing is armed while the canvas cannot be edited. */
  async setTool(kind: CanvasToolKind | null): Promise<void> {
    const bridge = this.bridge;
    if (!bridge || (kind !== null && !this.editable)) return;
    if (await bridge.setTool(kind)) this.patch({ tool: kind });
  }

  /** The ids an action on the selection acts on: the set's members, else the one selected object. */
  selectedIds(): string[] { return selectedIds(this.state); }

  /** An edit that reloads the canvas is under way: the reload selects id (undefined cancels). */
  selectOnReload(id: string | undefined): void {
    this.pendingSelection = id === undefined ? undefined : { id, text: false };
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
    this.patch({ selection: null, multi: [], scope: null, nodes: null, textEditing: null, textState: null, tool: null });
  }

  /** Presenting ended: the overlay comes back. */
  resume(): void {
    this.suspended = false;
    this.suspendGeneration += 1;
    if (this.bridge) void this.restore(this.bridge);
  }
}
