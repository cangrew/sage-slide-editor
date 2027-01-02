// Routing Edit > Cut, Copy and Paste: text keeps the native clipboard, objects go to the build feature,
// whose object clipboard feeds Paste, and Duplicate, through talk.compose duplicate.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComposeParams, ComposeResult, ElementResult } from '@sage/app-core/build-protocol';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { EDIT_COMMANDS, ObjectClipboard, objectsHaveFocus, routeEditCommand, setObjectEditHandler, type EditCommand } from '../src/main/build/clipboard.ts';
import { BuildController, NO_ID_STATUS, NO_SCENE_STATUS, ONE_OBJECT_CLIP_STATUS, TEXT_DUPLICATE_STATUS, tooManyStatus } from '../src/main/build/controller.ts';
import { canDuplicate } from '../src/main/build/menu.ts';
import { Store } from '../src/main/state/store.ts';
import { initialState, type AppState } from '../src/shared/state.ts';

function contents() {
  return { cut: vi.fn(), copy: vi.fn(), paste: vi.fn() };
}

function handler(fieldFocused = false, elsewhere = false) {
  return {
    run: vi.fn(async (_cmd: EditCommand) => {}),
    textFieldFocused: vi.fn(async () => fieldFocused),
    focusedElsewhere: vi.fn(() => elsewhere),
  };
}

afterEach(() => setObjectEditHandler(null));

describe('routeEditCommand', () => {
  it.each(EDIT_COMMANDS)('sends %s to webContents while canvas text has the caret', async (cmd) => {
    // Arrange
    const wc = contents();
    const h = handler();
    setObjectEditHandler(h);
    // Act
    const to = await routeEditCommand(cmd, { canvasText: true, contents: () => wc });
    // Assert
    expect(to).toBe('contents');
    expect(wc[cmd]).toHaveBeenCalledOnce();
    expect(h.run).not.toHaveBeenCalled();
  });

  it.each(EDIT_COMMANDS)('sends %s to webContents while a text field has the focus', async (cmd) => {
    // Arrange
    const wc = contents();
    const h = handler(true);
    setObjectEditHandler(h);
    // Act
    const to = await routeEditCommand(cmd, { canvasText: false, contents: () => wc });
    // Assert
    expect(to).toBe('contents');
    expect(wc[cmd]).toHaveBeenCalledOnce();
    expect(h.run).not.toHaveBeenCalled();
  });

  it.each(EDIT_COMMANDS)('with no object handler sends %s to webContents', async (cmd) => {
    // Arrange
    const wc = contents();
    // Act
    const to = await routeEditCommand(cmd, { canvasText: false, contents: () => wc });
    // Assert
    expect(to).toBe('contents');
    expect(wc[cmd]).toHaveBeenCalledOnce();
  });

  it('does nothing when no web contents has the focus and no handler is registered', async () => {
    // Act
    const to = await routeEditCommand('copy', { canvasText: false, contents: () => undefined });
    // Assert
    expect(to).toBe('none');
  });

  it.each(EDIT_COMMANDS)('gives %s to a registered object handler when no text has the focus', async (cmd) => {
    // Arrange
    const wc = contents();
    const h = handler(false);
    setObjectEditHandler(h);
    // Act
    const to = await routeEditCommand(cmd, { canvasText: false, contents: () => wc });
    // Assert
    expect(to).toBe('object');
    expect(h.run).toHaveBeenCalledWith(cmd);
    expect(wc[cmd]).not.toHaveBeenCalled();
  });

  it.each(EDIT_COMMANDS)('sends %s to webContents while another app window has the focus', async (cmd) => {
    // Arrange
    const wc = contents();
    const h = handler(false, true);
    setObjectEditHandler(h);
    // Act
    const to = await routeEditCommand(cmd, { canvasText: false, contents: () => wc });
    // Assert
    expect(to).toBe('contents');
    expect(wc[cmd]).toHaveBeenCalledOnce();
    expect(h.run).not.toHaveBeenCalled();
  });

  it('sends the command to webContents when the text focus query fails', async () => {
    // Arrange
    const wc = contents();
    const h = { ...handler(), textFieldFocused: vi.fn(async () => { throw new Error('window closing'); }) };
    setObjectEditHandler(h);
    // Act
    const to = await routeEditCommand('paste', { canvasText: false, contents: () => wc });
    // Assert
    expect(to).toBe('contents');
    expect(wc.paste).toHaveBeenCalledOnce();
    expect(h.run).not.toHaveBeenCalled();
  });
});

describe('objectsHaveFocus (the Duplicate guard)', () => {
  it.each([[true, false], [false, true]])('is false while a text field (%s) or another window (%s) has the focus', async (field, elsewhere) => {
    // Arrange
    setObjectEditHandler(handler(field, elsewhere));
    // Act and assert
    expect(await objectsHaveFocus()).toBe(false);
  });

  it('is true when only the canvas has the focus, or no handler is registered', async () => {
    expect(await objectsHaveFocus()).toBe(true);
    setObjectEditHandler(handler());
    expect(await objectsHaveFocus()).toBe(true);
  });
});

const EYE_HTML = '<div class="eyebrow" id="c5-eye">Eye</div>';
const EYE: ElementResult = { scene: 'scenes/tools.html', root: 'c5', html: EYE_HTML, ids: ['c5-eye'], made: null, builds: [{ beat: 'tools.d4c', index: 0, step: { sel: '#c5-eye' } }] };
const SELECTED = { id: 'c5-eye', tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: true };

/** A controller over fakes: talk.element answers EYE, compose duplicate names a copy, apply succeeds. */
function objects(root: string | null = 'c5', element = async (_id: string): Promise<ElementResult> => EYE) {
  const store = new Store<AppState>(initialState);
  store.patch('editing', { selection: SELECTED });
  const clipboard = new ObjectClipboard();
  const calls: string[] = [];
  const composed: ComposeParams[] = [];
  const applied: EditOp[] = [];
  const selected: string[] = [];
  const copyOp = (id: string): NonNullable<ComposeResult['op']> => ({ op: 'batch', args: { title: 'Paste', ops: [{ op: 'pasteElement', args: { id, root: 'c5', html: EYE_HTML, dx: 24, dy: 24 } }] } });
  const ctl = new BuildController({
    store, editable: () => true, clipboard,
    element: async (id) => { const e = await element(id); calls.push(`element ${id}`); return e; },
    compose: async (p) => { calls.push('delete'); composed.push(p); return { op: { op: 'batch', args: { title: 'Delete', ops: [] } }, jsRefs: [] }; },
    composeInsert: async () => { throw new Error('no insert here'); },
    composeDuplicate: async (p) => { calls.push('duplicate'); composed.push(p); return { op: copyOp('c5-x-box-0000'), ids: ['c5-x-box-0000'] }; },
    activeRoot: async () => root,
    stack: async () => null,
    saveText: async () => {},
    selectAfterReload: (id) => { selected.push(id); return () => {}; },
    apply: async (op) => { calls.push('apply'); applied.push(op); return { ok: true } as never; },
    chooseImage: async () => undefined, addAsset: async () => { throw new Error('no assets here'); }, systemImage: async () => undefined,
  });
  return { store, clipboard, ctl, calls, composed, applied, selected };
}

describe('object clipboard', () => {
  it('duplicates the selection as one compose duplicate and selects the copy', async () => {
    // Arrange
    const { ctl, calls, composed, applied, selected } = objects();
    // Act
    const ok = await ctl.duplicate();
    // Assert
    expect(ok).toBe(true);
    expect(composed).toEqual([{ intent: 'duplicate', ids: ['c5-eye'] }]);
    expect(calls).toEqual(['duplicate', 'apply']);
    expect(applied).toHaveLength(1);
    expect(selected).toEqual(['c5-x-box-0000']);
  });

  it('duplicates every selected object with one compose duplicate', async () => {
    // Arrange
    const { store, ctl, composed, calls } = objects();
    const item = (id: string) => ({ id, tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: false });
    store.patch('editing', { multi: [item('c5-eye'), item('c5-box')] });
    // Act
    const ok = await ctl.duplicate();
    // Assert
    expect(ok).toBe(true);
    expect(composed).toEqual([{ intent: 'duplicate', ids: ['c5-eye', 'c5-box'] }]);
    expect(calls).toEqual(['duplicate', 'apply']);
  });

  it('refuses to duplicate more objects than one batch holds, composing nothing', async () => {
    // Arrange
    const { store, ctl, calls } = objects();
    const item = (id: string) => ({ id, tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: false });
    store.patch('editing', { multi: Array.from({ length: 201 }, (_, i) => item(`o${i}`)) });
    // Act
    const ok = await ctl.duplicate();
    // Assert
    expect(ok).toBe(false);
    expect(calls).toEqual([]);
    expect(store.state.status).toBe(tooManyStatus('duplicate'));
  });

  it.each(['cut', 'copy'] as const)('%s refuses a set rather than taking only its primary', async (action) => {
    // Arrange
    const { store, ctl, calls, clipboard } = objects();
    const item = (id: string) => ({ id, tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: false });
    store.patch('editing', { multi: [item('c5-eye'), item('c5-box')] });
    // Act
    const ok = await ctl[action]();
    // Assert
    expect(ok).toBe(false);
    expect(calls).toEqual([]);
    expect(clipboard.get()).toBeNull();
    expect(store.state.status).toBe(ONE_OBJECT_CLIP_STATUS);
  });

  it('copies from talk.element and pastes the html into the shown root', async () => {
    // Arrange: the canvas now shows another scene than the one copied from.
    const { ctl, clipboard, composed } = objects('c4');
    // Act
    await ctl.copy();
    const ok = await ctl.paste();
    // Assert
    expect(clipboard.get()).toEqual({ html: EYE_HTML, steps: EYE.builds, root: 'c5' });
    expect(ok).toBe(true);
    expect(composed).toEqual([{ intent: 'duplicate', html: EYE_HTML, root: 'c4' }]);
  });

  it('cut copies, deletes through compose delete, and paste brings it back', async () => {
    // Arrange
    const { ctl, calls, composed, clipboard } = objects();
    // Act
    const cut = await ctl.cut();
    const pasted = await ctl.paste();
    // Assert
    expect(cut).toBe(true);
    expect(pasted).toBe(true);
    expect(calls).toEqual(['element c5-eye', 'delete', 'apply', 'duplicate', 'apply']);
    expect(composed).toEqual([{ intent: 'delete', ids: ['c5-eye'] }, { intent: 'duplicate', html: EYE_HTML, root: 'c5' }]);
    // The steps stay on the clipboard but are not pasted, so the pasted object has no builds.
    expect(clipboard.get()?.steps).toEqual(EYE.builds);
    expect(composed[1]).not.toHaveProperty('steps');
  });

  it('paste with an empty object clipboard does nothing', async () => {
    // Arrange
    const { ctl, calls, store } = objects();
    // Act
    const ok = await ctl.paste();
    // Assert
    expect(ok).toBe(false);
    expect(calls).toEqual([]);
    expect(store.state.error).toBeNull();
  });

  it('a failed copy leaves the clipboard and the object alone', async () => {
    // Arrange
    const { ctl, clipboard, calls, store } = objects('c5', async () => { throw new Error('no such element'); });
    clipboard.set({ html: '<p id="old">o</p>', steps: [], root: 'c5' });
    // Act
    const ok = await ctl.cut();
    // Assert
    expect(ok).toBe(false);
    expect(clipboard.get()?.html).toBe('<p id="old">o</p>');
    expect(calls).toEqual([]);
    expect(store.state.error).toBe('Could not copy #c5-eye: no such element');
  });

  it('a cut whose delete refuses leaves the clipboard and the object alone', async () => {
    // Arrange: talk.element answers, then text editing starts before the delete runs.
    const { ctl, clipboard, calls, store } = objects('c5', async () => { store.patch('editing', { textEditing: 'c5-eye' }); return EYE; });
    clipboard.set({ html: '<p id="old">o</p>', steps: [], root: 'c5' });
    // Act
    const ok = await ctl.cut();
    // Assert
    expect(ok).toBe(false);
    expect(clipboard.get()?.html).toBe('<p id="old">o</p>');
    expect(calls).toEqual(['element c5-eye']);
  });

  it.each(['copy', 'cut', 'duplicate'] as const)('%s of an address selection (no id) refuses with a status', async (action) => {
    // Arrange: the canvas names an id-less element by its address.
    const { ctl, calls, store, clipboard } = objects();
    store.patch('editing', { selection: { ...SELECTED, id: 'g1>div.t' } });
    // Act
    const ok = await ctl[action]();
    // Assert
    expect(ok).toBe(false);
    expect(calls).toEqual([]);
    expect(clipboard.get()).toBeNull();
    expect(store.state.status).toBe(NO_ID_STATUS);
    expect(store.state.error).toBeNull();
  });

  it('Edit > Duplicate is disabled for an address selection and while text is edited', () => {
    // Arrange
    const at = (editing: Partial<AppState['editing']>): AppState => ({ ...initialState, editing: { ...initialState.editing, canEdit: true, ...editing } });
    // Act and assert
    expect(canDuplicate(at({ selection: SELECTED }))).toBe(true);
    expect(canDuplicate(at({ selection: { ...SELECTED, id: 'g1>div.t' } }))).toBe(false);
    expect(canDuplicate(at({ selection: SELECTED, textEditing: 'c5-eye' }))).toBe(false);
  });

  it('duplicate while canvas text is edited stays with the text', async () => {
    // Arrange
    const { ctl, calls, store } = objects();
    store.patch('editing', { textEditing: 'c5-eye' });
    // Act
    const ok = await ctl.duplicate();
    // Assert
    expect(ok).toBe(false);
    expect(calls).toEqual([]);
    expect(store.state.status).toBe(TEXT_DUPLICATE_STATUS);
  });

  it('paste with no scene on the canvas refuses instead of using the copied root', async () => {
    // Arrange
    const { ctl, calls, store, clipboard } = objects(null);
    clipboard.set({ html: EYE_HTML, steps: [], root: 'c5' });
    // Act
    const ok = await ctl.paste();
    // Assert
    expect(ok).toBe(false);
    expect(calls).toEqual([]);
    expect(store.state.status).toBe(NO_SCENE_STATUS);
  });
});
