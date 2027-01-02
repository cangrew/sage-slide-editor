// EditingController with a multi-selection: the page's selection, moveMany, resizeMany and rotateMany
// messages, the silent restore after a reload and the refresh after a batch.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { routeEditCommand, setObjectEditHandler, TEXT_FOCUS_SELECTOR } from '../src/main/build/clipboard.ts';
import { editingHarness, item, settle } from './helpers/editing-harness.ts';

const canvas = (m: Record<string, unknown>) => ({ kind: 'canvas', ...m });
const ids = (items: readonly { id: string }[]) => items.map((i) => i.id);

describe('the selection message', () => {
  it('sets the set and its primary from the page', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need1'), item('need2')], primary: 'need2' });
    // Act
    h.ctl.canvasMessage(canvas({ type: 'selection', id: 'need2', ids: ['need1', 'need2'] }));
    await settle();
    // Assert
    expect(ids(h.store.state.editing.multi)).toEqual(['need1', 'need2']);
    expect(h.store.state.editing.selection?.id).toBe('need2');
    expect(h.ctl.selectedIds()).toEqual(['need1', 'need2']);
  });

  it('is cleared by an empty selection and by a plain select', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need1'), item('need2')], primary: 'need1' });
    h.ctl.canvasMessage(canvas({ type: 'selection', ids: ['need1', 'need2'] }));
    await settle();
    // Act
    h.ctl.canvasMessage(canvas({ type: 'selection', ids: [] }));
    const afterEmpty = h.store.state.editing.multi;
    h.ctl.canvasMessage(canvas({ type: 'selection', ids: ['need1', 'need2'] }));
    await settle();
    h.ctl.canvasMessage(canvas({ type: 'select', id: 'need1', tag: 'div', left: 0, top: 0, width: 1, height: 1, fontSize: 16, movable: true, editable: false }));
    // Assert
    expect(afterEmpty).toEqual([]);
    expect(h.store.state.editing.multi).toEqual([]);
    expect(h.ctl.selectedIds()).toEqual(['need1']);
  });

  it('loses to a select posted while the page was asked', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need1'), item('need2')], primary: 'need1' });
    // Act
    h.ctl.canvasMessage(canvas({ type: 'selection', ids: ['need1', 'need2'] }));
    h.ctl.canvasMessage(canvas({ type: 'select' }));
    await settle();
    // Assert
    expect(h.store.state.editing.multi).toEqual([]);
    expect(h.store.state.editing.selection).toBeNull();
  });
});

describe('the restore after a reload', () => {
  it('reselects the whole set silently, primary first', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need1'), item('need2')], primary: 'need2' });
    h.store.patch('editing', { selection: item('need2'), multi: [item('need1'), item('need2')] });
    // Act
    h.ctl.booted(h.bridge);
    await settle();
    // Assert
    expect(h.calls).toEqual([['enable', null], ['selectMany', ['need2', 'need1'], true]]);
    expect(ids(h.store.state.editing.multi)).toEqual(['need1', 'need2']);
    expect(h.store.state.editing.selection?.id).toBe('need2');
  });

  it('falls back to one object when only one is left on the page', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need1')], primary: 'need1' });
    h.store.patch('editing', { selection: item('need1'), multi: [item('need1'), item('need2')] });
    // Act
    h.ctl.booted(h.bridge);
    await settle();
    // Assert
    expect(h.store.state.editing.multi).toEqual([]);
    expect(h.ctl.selectedIds()).toEqual(['need1']);
  });
  it.each(['restore', 'selectMany'])('%s loses to a select posted while the set was asked for', async (path) => {
    // Arrange
    const h = editingHarness({ items: [item('need1'), item('need2')], primary: 'need2' });
    h.store.patch('editing', { selection: item('need2'), multi: [item('need1'), item('need2')] });
    const answer = h.bridge.selectMany.bind(h.bridge);
    let release = (): void => {};
    h.bridge.selectMany = (ids, silent) => new Promise((r) => { release = () => r(answer(ids, silent)); });
    // Act
    if (path === 'restore') h.ctl.booted(h.bridge); else void h.ctl.selectMany(['need2', 'need1']);
    await settle();
    h.ctl.canvasMessage(canvas({ type: 'select', id: 'need3', tag: 'div', left: 0, top: 0, width: 1, height: 1, fontSize: 16, movable: true, editable: false }));
    release();
    await settle();
    // Assert
    expect(h.store.state.editing.multi).toEqual([]);
    expect(h.ctl.selectedIds()).toEqual(['need3']);
  });
});

describe('moveMany, resizeMany and rotateMany', () => {
  const moved = [{ id: 'need1', left: 110, top: 20 }, { id: 'need2', left: 130, top: 40 }];

  it('applies a drag, then a resize, of the set as one undoable batch each', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need1'), item('need2')], primary: 'need1' });
    h.store.patch('editing', { selection: item('need1'), multi: [item('need1'), item('need2')] });
    // Act
    h.ctl.canvasMessage(canvas({ type: 'moveMany', items: moved }));
    await settle();
    // Assert
    expect(h.ops).toHaveLength(1);
    expect(h.ops[0]).toMatchObject({ op: 'batch', args: { title: 'Move 2 Objects' } });
    expect(h.store.state.editing.undoTitle).toBe('Undo Move 2 Objects');
    expect(h.calls).not.toContainEqual(['reload']);
    h.ctl.canvasMessage(canvas({ type: 'resizeMany', items: moved.map((m) => ({ ...m, width: 50, height: 60 })) }));
    await settle();
    expect(h.ops).toHaveLength(2);
    expect(h.store.state.editing.undoTitle).toBe('Undo Resize 2 Objects');
  });

  it('refreshes every member box through items()', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need1', { left: 110 }), item('need2', { left: 130 })], primary: 'need1' });
    h.store.patch('editing', { selection: item('need1'), multi: [item('need1'), item('need2')] });
    // Act
    h.ctl.canvasMessage(canvas({ type: 'moveMany', items: moved }));
    await settle();
    // Assert
    expect(h.calls).toContainEqual(['items']);
    expect(h.store.state.editing.multi.map((i) => i.left)).toEqual([110, 130]);
    expect(h.store.state.editing.selection?.left).toBe(110);
  });

  it('applies a rotate of the set as one undoable batch', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need1'), item('need2')], primary: 'need1' });
    h.store.patch('editing', { selection: item('need1'), multi: [item('need1'), item('need2')] });
    // Act
    h.ctl.canvasMessage(canvas({ type: 'rotateMany', items: moved.map((m) => ({ ...m, rotate: 90 })) }));
    await settle();
    // Assert
    expect(h.ops).toHaveLength(1);
    expect(h.ops[0]).toMatchObject({ op: 'batch', args: { title: 'Rotate 2 Objects' } });
    expect(h.store.state.editing.undoTitle).toBe('Undo Rotate 2 Objects');
  });
});

describe('Edit > Select All', () => {
  afterEach(() => setObjectEditHandler(null));
  const contents = () => ({ cut: vi.fn(), copy: vi.fn(), paste: vi.fn(), selectAll: vi.fn() });
  /** Routes Select All as the menu does, with the App's handler sending it to the controller. */
  function selectAll(h: ReturnType<typeof editingHarness>, fieldFocused: boolean, canvasText = false) {
    setObjectEditHandler({ run: () => h.ctl.selectAll(), textFieldFocused: async () => fieldFocused, focusedElsewhere: () => false });
    const wc = contents();
    return { wc, to: routeEditCommand('selectAll', { canvasText, contents: () => wc }) };
  }
  const bridged = (h: ReturnType<typeof editingHarness>) => h.calls.filter((c) => c[0] === 'selectAll');

  it('selects the text of a focused field and does not call the bridge', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need1'), item('need2')], primary: null });
    // Act
    const { wc, to } = selectAll(h, true);
    // Assert
    expect(await to).toBe('contents');
    expect(wc.selectAll).toHaveBeenCalledOnce();
    expect(bridged(h)).toEqual([]);
  });

  it('leaves canvas text editing to the canvas web contents', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need1')], primary: 'need1' });
    // Act
    const { wc, to } = selectAll(h, false, true);
    // Assert
    expect(await to).toBe('contents');
    expect(wc.selectAll).toHaveBeenCalledOnce();
    expect(bridged(h)).toEqual([]);
  });

  it('with nothing focused asks the bridge to select every object', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need1'), item('need2')], primary: null });
    // Act
    const { wc, to } = selectAll(h, false);
    // Assert
    expect(await to).toBe('object');
    expect(bridged(h)).toEqual([['selectAll']]);
    expect(wc.selectAll).not.toHaveBeenCalled();
  });

  it('keeps the native command for a focused iframe but not for the canvas webview', () => {
    // Arrange
    const focusable = TEXT_FOCUS_SELECTOR.split(',').map((x) => x.trim());
    // Assert
    expect(focusable).toContain('iframe');
    expect(focusable).not.toContain('webview');
  });
});

describe('rotate', () => {
  const rotate = (id: string) => canvas({ type: 'rotate', id, rotate: 45 });

  it('applies a rotate of the one selected, rotatable object as one step titled Rotate', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need3', { rotatable: true })], primary: 'need3' });
    h.store.patch('editing', { selection: item('need3', { rotatable: true }) });
    // Act
    h.ctl.canvasMessage(rotate('need3'));
    await settle();
    // Assert
    expect(h.ops).toEqual([{ op: 'setStyle', args: { id: 'need3', style: { rotate: 45 } } }]);
    expect(h.store.state.editing.undoTitle).toBe('Undo Rotate');
    expect(h.calls).not.toContainEqual(['reload']);
  });

  it('applies a rotate of an addressed selection on its address, as a move is', async () => {
    // Arrange
    const h = editingHarness({ items: [item('card>div.t', { rotatable: true })], primary: 'card>div.t' });
    h.store.patch('editing', { selection: item('card>div.t', { rotatable: true }) });
    // Act
    h.ctl.canvasMessage(rotate('card>div.t'));
    await settle();
    // Assert
    expect(h.ops).toEqual([{ op: 'setStyle', args: { id: 'card>div.t', style: { rotate: 45 } } }]);
  });

  it('drops a rotate for an object that is not rotatable, not selected or in a set', async () => {
    // Arrange
    const h = editingHarness({ items: [item('need1'), item('need2')], primary: 'need1' });
    // Act: not rotatable
    h.store.patch('editing', { selection: item('need1', { rotatable: false }) });
    h.ctl.canvasMessage(rotate('need1'));
    // Act: rotatable unknown (no opts.build info)
    h.store.patch('editing', { selection: item('need1') });
    h.ctl.canvasMessage(rotate('need1'));
    // Act: another id than the selection
    h.store.patch('editing', { selection: item('need1', { rotatable: true }) });
    h.ctl.canvasMessage(rotate('need2'));
    // Act: the selection is a set
    h.store.patch('editing', { selection: item('need1', { rotatable: true }), multi: [item('need1'), item('need2')] });
    h.ctl.canvasMessage(rotate('need1'));
    await settle();
    // Assert: each refused turn resyncs the canvas, so its rotated preview does not stay
    expect(h.ops).toEqual([]);
    expect(h.calls.filter((c) => c[0] === 'reload')).toHaveLength(4);
  });
});
