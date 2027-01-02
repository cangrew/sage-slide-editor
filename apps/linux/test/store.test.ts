import { describe, expect, it } from 'vitest';
import { ELEMENT_ID } from '@sage/app-core/build-protocol';
import { MAX_CANVAS_ITEMS } from '@sage/app-core/inspector-canvas';
import { Store } from '../src/main/state/store.ts';
import { emptyEditing, initialState, selectedIds, type AppState, type EditingState } from '../src/shared/state.ts';
import { initialAnimations } from '../src/shared/state/animations.ts';
import { commandSchema } from '../src/shared/commands.ts';
import { EditingController, type EditingOptions } from '../src/main/canvas/editing-controller.ts';
import { initialLayers } from '../src/shared/state/layers.ts';

describe('Store', () => {
  it('replaces state immutably and coalesces notifications into one per microtask', async () => {
    const s = new Store({ a: { x: 1, y: 2 }, b: 'b' });
    const before = s.state;
    const seen: unknown[] = [];
    s.subscribe((v) => seen.push(v));
    s.patch('a', { x: 5 });
    s.set('b', 'c');
    expect(before).toEqual({ a: { x: 1, y: 2 }, b: 'b' });
    expect(s.state).toEqual({ a: { x: 5, y: 2 }, b: 'c' });
    expect(seen).toEqual([]);
    await Promise.resolve();
    expect(seen).toEqual([{ a: { x: 5, y: 2 }, b: 'c' }]);
  });

  it('an update that returns the same object notifies nobody', async () => {
    const s = new Store({ n: 1 });
    let calls = 0;
    s.subscribe(() => calls++);
    s.update((v) => v);
    s.set('n', 1);
    await Promise.resolve();
    expect(calls).toBe(0);
  });

  it('flush delivers at once and unsubscribe stops delivery', () => {
    const s = new Store({ n: 1 });
    const seen: number[] = [];
    const off = s.subscribe((v) => seen.push(v.n));
    s.set('n', 2);
    s.flush();
    off();
    s.set('n', 3);
    s.flush();
    expect(seen).toEqual([2]);
  });
});

describe('the drawing scope in the editing state', () => {
  function editing(overlay?: unknown) {
    const store = new Store<AppState>(initialState);
    const opts = {
      store, sidecar: { current: undefined }, canvas: { overlay, reload: () => {} },
      script: () => 'canvas.js', nativeUndo: () => {},
    } as unknown as EditingOptions;
    return { store, ctl: new EditingController(opts) };
  }
  const part = { id: 'dia>svg>rect', tag: 'rect', left: 0, top: 0, width: 4, height: 2, fontSize: 16, movable: false, editable: false };

  it('starts with no drawing entered', () => {
    expect(initialState.editing.scope).toBeNull();
  });

  it('stores the scope each select reports, and null when a select has none', () => {
    // Arrange
    const { store, ctl } = editing();
    // Act
    ctl.canvasMessage({ kind: 'canvas', type: 'select', ...part, scope: 'dia>svg' });
    const inside = store.state.editing;
    ctl.canvasMessage({ kind: 'canvas', type: 'select', id: null, scope: null });
    const left = store.state.editing;
    ctl.canvasMessage({ kind: 'canvas', type: 'select', ...part, scope: 'dia>svg' });
    ctl.canvasMessage({ kind: 'canvas', type: 'select', ...part, id: 'a' });
    // Assert
    expect(inside.scope).toBe('dia>svg');
    expect(inside.selection?.id).toBe('dia>svg>rect');
    expect(left.scope).toBeNull();
    expect(store.state.editing.scope).toBeNull();
  });

  it('a reset clears the scope', () => {
    // Arrange
    const { store, ctl } = editing();
    ctl.canvasMessage({ kind: 'canvas', type: 'select', ...part, scope: 'dia>svg' });
    // Act
    ctl.reset();
    // Assert
    expect(store.state.editing.scope).toBeNull();
  });

  it('a host select outside the entered drawing clears the scope', async () => {
    // Arrange: the canvas leaves the drawing on that select and reports no scope
    const a = { ...part, id: 'a', tag: 'div' };
    const { store, ctl } = editing({ pick: async () => ({ object: a, scope: null }) });
    store.patch('editing', { canEdit: true });
    ctl.canvasMessage({ kind: 'canvas', type: 'select', ...part, scope: 'dia>svg' });
    // Act
    await ctl.selectObject('a');
    // Assert
    expect(store.state.editing.selection?.id).toBe('a');
    expect(store.state.editing.scope).toBeNull();
  });

  const settle = () => new Promise((r) => setTimeout(r, 0));
  const inDrawing = (overlay: unknown) => {
    const e = editing(overlay);
    e.store.patch('editing', { canEdit: true });
    e.ctl.canvasMessage({ kind: 'canvas', type: 'select', ...part, scope: 'dia>svg' });
    return e;
  };

  it('a reload re-enters the drawing and keeps the part selected in it', async () => {
    // Arrange
    const calls: unknown[][] = [];
    const bridge = { enable: async (...a: unknown[]) => { calls.push(a); return { object: part, scope: 'dia>svg' }; } };
    const { store, ctl } = inDrawing(bridge);
    // Act
    ctl.booted(bridge as never);
    await settle();
    // Assert
    expect(calls).toEqual([['canvas.js', 'dia>svg>rect', 'dia>svg']]);
    expect(store.state.editing.selection?.id).toBe('dia>svg>rect');
    expect(store.state.editing.scope).toBe('dia>svg');
  });

  it('a reload outside any drawing passes a null scope and takes the pick\'s object', async () => {
    // Arrange: enable answers with a CanvasPick ({ object, scope }), never a bare object
    const a = { ...part, id: 'a', tag: 'div' };
    const calls: unknown[][] = [];
    const bridge = { enable: async (...args: unknown[]) => { calls.push(args); return { object: a, scope: null }; } };
    const { store, ctl } = editing(bridge);
    store.patch('editing', { canEdit: true, selection: a });
    // Act
    ctl.booted(bridge as never);
    await settle();
    // Assert
    expect(calls).toEqual([['canvas.js', 'a', null]]);
    expect(store.state.editing.selection).toEqual(a);
    expect(store.state.editing.scope).toBeNull();
  });

  it('a host select the canvas cannot resolve keeps the scope the canvas stays in', async () => {
    // Arrange
    const { store, ctl } = inDrawing({ pick: async () => ({ object: null, scope: 'dia>svg' }) });
    // Act
    await ctl.selectObject('gone');
    // Assert
    expect(store.state.editing.selection).toBeNull();
    expect(store.state.editing.scope).toBe('dia>svg');
  });

  it('presenting clears the scope', async () => {
    // Arrange
    const { store, ctl } = inDrawing({ disable: () => {} });
    // Act
    await ctl.suspend();
    // Assert
    expect(store.state.editing.scope).toBeNull();
  });

  it('Leave Drawing asks the canvas and clears the scope, and does nothing outside a drawing or mid-text', async () => {
    // Arrange
    let left = 0;
    const { store, ctl } = inDrawing({ leaveDrawing: async () => { left++; } });
    store.patch('editing', { textEditing: 'dia>svg>rect' });
    // Act
    await ctl.leaveDrawing();
    const midText = left;
    store.patch('editing', { textEditing: null });
    await ctl.leaveDrawing();
    await ctl.leaveDrawing();
    // Assert
    expect(midText).toBe(0);
    expect(left).toBe(1);
    expect(store.state.editing.scope).toBeNull();
  });

  it('Enter Drawing is skipped mid-text and says so when the selection is not a drawing', async () => {
    // Arrange
    let entered = 0;
    const { store, ctl } = editing({ enterDrawing: async () => { entered++; return false; } });
    store.patch('editing', { canEdit: true, selection: { ...part, id: 'a', tag: 'div' }, textEditing: 'a' });
    // Act
    await ctl.enterDrawing();
    const midText = entered;
    store.patch('editing', { textEditing: null });
    await ctl.enterDrawing();
    // Assert
    expect(midText).toBe(0);
    expect(entered).toBe(1);
    expect(store.state.status).toMatch(/not a drawing/);
  });
});

describe('animations slice and commands', () => {
  it('starts with an empty catalog, no status and nothing previewing', () => {
    expect(initialState.animations).toEqual(initialAnimations);
    expect(initialAnimations).toEqual({ catalog: [], selectedId: null, loading: false, status: null, previewing: null, shown: 0, gallery: false });
  });

  it('accepts the animations commands', () => {
    expect(commandSchema.safeParse({ type: 'animations.show' }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'animations.reload' }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'animations.select', id: 'fly-in' }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'animations.select', id: null }).success).toBe(true);
  });

  it('refuses malformed animations commands', () => {
    expect(commandSchema.safeParse({ type: 'animations.unknown' }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'animations.select', id: '' }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'animations.select' }).success).toBe(false);
  });
});

describe('the editing slice', () => {
  const sel = { id: 'a', tag: 'div', left: 0, top: 0, width: 1, height: 1, fontSize: 16, movable: true, editable: false };
  const item = (id: string) => ({ ...sel, id });

  it('starts with no multi-selection and no selected ids', () => {
    expect(emptyEditing.multi).toEqual([]);
    expect(selectedIds(emptyEditing)).toEqual([]);
  });

  it('selectedIds is the set when two or more are selected, else the one selection', () => {
    const one: EditingState = { ...emptyEditing, selection: sel };
    expect(selectedIds(one)).toEqual(['a']);
    expect(selectedIds({ ...one, multi: [item('b'), item('a')] })).toEqual(['b', 'a']);
  });
});

describe('canvas.selectMany', () => {
  it.each([
    { type: 'canvas.selectMany', ids: ['a', 'b'] },
    { type: 'canvas.selectMany', ids: [] },
  ])('accepts $ids', (cmd) => {
    expect(commandSchema.safeParse(cmd).success).toBe(true);
  });

  it.each([
    { type: 'canvas.selectMany' },
    { type: 'canvas.selectMany', ids: 'a' },
    { type: 'canvas.selectMany', ids: [''] },
    { type: 'canvas.selectMany', ids: [1] },
    { type: 'canvas.selectMany', ids: Array.from({ length: MAX_CANVAS_ITEMS + 1 }, (_, i) => `o${i}`) },
  ])('rejects %j', (cmd) => {
    expect(commandSchema.safeParse(cmd).success).toBe(false);
  });
});

describe('the layers slice', () => {
  it('starts empty: no chapter, no rows, nothing hidden', () => {
    expect(initialLayers).toEqual({ chapter: null, rows: [], hidden: [] });
    expect(initialState.layers).toBe(initialLayers);
  });
});

describe('layers commands', () => {
  it.each([
    { type: 'layers.refresh' },
    { type: 'layers.select', id: 'fifty-n' },
    { type: 'layers.select', id: 'src1', additive: true },
    { type: 'layers.toggleHidden', id: 'stations' },
  ])('accepts %j', (cmd) => {
    expect(commandSchema.safeParse(cmd).success).toBe(true);
  });

  it.each([
    { type: 'layers.select' },
    { type: 'layers.select', id: '' },
    { type: 'layers.select', id: 'a b' },
    { type: 'layers.select', id: '#c4' },
    { type: 'layers.select', id: 'x'.repeat(129) },
    { type: 'layers.select', id: 'a', additive: 'yes' },
    { type: 'layers.toggleHidden' },
    { type: 'layers.toggleHidden', id: 7 },
    { type: 'layers.toggleHidden', id: '1a' },
  ])('rejects %j', (cmd) => {
    expect(commandSchema.safeParse(cmd).success).toBe(false);
  });

  it.each(['a', 'x'.repeat(128), 'x'.repeat(129), '_a-1', '1a', 'g1>div.t'])(
    'follows the build protocol element id rule for %s',
    (id) => {
      expect(commandSchema.safeParse({ type: 'layers.select', id }).success).toBe(ELEMENT_ID.test(id));
    },
  );
});
