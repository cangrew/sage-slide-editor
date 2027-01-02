// The layout feature: its commands and the Format > Align and Distribute submenu.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { arrangeItem, type AlignEdge, type ArrangeItem } from '@sage/app-core/arrange';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { ArrangeController, lockOp } from '../src/main/layout/arrange-controller.ts';
import { Store } from '../src/main/state/store.ts';
import type { App } from '../src/main/app.ts';
import { setObjectEditHandler } from '../src/main/build/clipboard.ts';
import { installLayout } from '../src/main/layout/install.ts';
import { menuTemplate } from '../src/main/menu.ts';
import { LAYOUT_SUBMENU, LOCK_ACCELERATOR, layoutMenu } from '../src/main/layout/menu.ts';
import type { MenuHost } from '../src/main/menu-types.ts';
import { commandSchema } from '../src/shared/commands.ts';
import { initialState, type AppState, type SelectionItem } from '../src/shared/state.ts';
import type { LayerRowView } from '../src/shared/state/layers.ts';

const host = { store: { state: initialState, subscribe: () => () => {} }, dispatch: async () => {} } as MenuHost;

describe('the layout commands', () => {
  it.each([
    { type: 'layout.align', edge: 'left', to: 'selection' },
    { type: 'layout.align', edge: 'center', to: 'slide' },
    { type: 'layout.align', edge: 'bottom', to: 'selection' },
    { type: 'layout.distribute', axis: 'horizontal' },
    { type: 'layout.distribute', axis: 'vertical' },
    { type: 'layout.matchSize', dimension: 'width' },
    { type: 'layout.matchSize', dimension: 'size' },
  ])('accepts %j', (cmd) => {
    // Act
    const parsed = commandSchema.safeParse(cmd);
    // Assert
    expect(parsed.success).toBe(true);
  });

  it.each([
    { type: 'layout.align' },
    { type: 'layout.align', edge: 'diagonal', to: 'slide' },
    { type: 'layout.align', edge: 'left', to: 'page' },
    // The app-core arrange vocabulary (center, size), not the UK menu spelling.
    { type: 'layout.align', edge: 'centre', to: 'slide' },
    { type: 'layout.matchSize', dimension: 'both' },
    { type: 'layout.distribute', axis: 'depth' },
    { type: 'layout.matchSize', dimension: 'depth' },
    { type: 'layout.rotate' },
  ])('rejects %j', (cmd) => {
    // Act
    const parsed = commandSchema.safeParse(cmd);
    // Assert
    expect(parsed.success).toBe(false);
  });
});

const object = (id: string): SelectionItem => ({ id, tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: false });
/** An editable, paused state with `n` objects selected (a set from two). */
function selected(n: number): AppState {
  const items = Array.from({ length: n }, (_, i) => object(`o${i}`));
  return { ...initialState, editing: { ...initialState.editing, canEdit: true, selection: items[0] ?? null, multi: n > 1 ? items : [] } };
}
const arrangeOf = (s: AppState) => (layoutMenu(host, s).format ?? []).find((i) => i.label === LAYOUT_SUBMENU);
const itemsOf = (s: AppState) => (arrangeOf(s)?.submenu ?? []) as MenuItemConstructorOptions[];
const sub = (s: AppState, label: string) => (itemsOf(s).find((i) => i.label === label)?.submenu ?? []) as MenuItemConstructorOptions[];
const enabled = (s: AppState, label: string) => itemsOf(s).find((i) => i.label === label)?.enabled;

describe('the Format > Align and Distribute submenu', () => {
  it('starts its Format group with a separator', () => {
    // Act
    const format = layoutMenu(host, initialState).format ?? [];
    // Assert
    expect(format[0]).toEqual({ type: 'separator' });
  });

  it.each([
    { n: 0, arrange: false, selection: false, slide: false, distribute: false, match: false },
    { n: 1, arrange: true, selection: false, slide: true, distribute: false, match: false },
    { n: 2, arrange: true, selection: true, slide: true, distribute: false, match: true },
    { n: 3, arrange: true, selection: true, slide: true, distribute: true, match: true },
  ])('enables by selection count: $n selected', ({ n, arrange, selection, slide, distribute, match }) => {
    // Act
    const s = selected(n);
    // Assert
    expect(arrangeOf(s)?.enabled).toBe(arrange);
    expect(sub(s, 'Align').map((i) => i.label)).toEqual(['Left', 'Centre', 'Right', 'Top', 'Middle', 'Bottom']);
    expect(sub(s, 'Align').every((i) => i.enabled === selection)).toBe(true);
    expect(sub(s, 'Align to Slide').every((i) => i.enabled === slide)).toBe(true);
    expect(enabled(s, 'Distribute Horizontally')).toBe(distribute);
    expect(enabled(s, 'Distribute Vertically')).toBe(distribute);
    expect(['Match Width', 'Match Height', 'Match Size'].map((l) => enabled(s, l))).toEqual([match, match, match]);
  });

  it('disables every item while a selected id is a canvas address', () => {
    // Arrange
    const one = { ...object('g1>div.t') };
    const s = { ...initialState, editing: { ...initialState.editing, canEdit: true, selection: one, multi: [] } };
    // Assert
    expect(arrangeOf(s)?.enabled).toBe(false);
    expect(sub(s, 'Align to Slide').every((i) => i.enabled === false)).toBe(true);
  });

  it('renders in the application menu', () => {
    // Act
    const format = menuTemplate(host, initialState).find((m) => m.label === 'F&ormat');
    // Assert
    const items = (format?.submenu ?? []) as MenuItemConstructorOptions[];
    expect(items.find((i) => i.label === LAYOUT_SUBMENU)?.enabled).toBe(false);
  });

  it('leaves the Arrange label to the stacking submenu', () => {
    // Act
    const labels = (layoutMenu(host, selected(3)).format ?? []).map((i) => i.label);
    // Assert
    expect(LAYOUT_SUBMENU).toBe('Align and Distribute');
    expect(labels).not.toContain('Arrange');
  });
});

const box = (id: string, x: number, w = 100): ArrangeItem => arrangeItem({ id, left: x, top: 0, width: w, height: 50, rect: { x, y: 0, w, h: 50 } });

function controller(items: ArrangeItem[] | null) {
  const store = new Store<AppState>(initialState);
  const apply = vi.fn(async (_op: EditOp) => ({}) as never);
  const arrange = new ArrangeController({ store, editable: () => true, items: async () => items, selectedIds: () => ['a', 'b'], apply });
  return { store, apply, arrange };
}

describe('the arrange controller', () => {
  it('applies one batch op when several objects change', async () => {
    // Arrange
    const { apply, arrange } = controller([box('a', 0), box('b', 300), box('c', 600)]);
    // Act
    await arrange.run({ kind: 'align', edge: 'right', to: 'selection' });
    // Assert
    expect(apply).toHaveBeenCalledTimes(1);
    const op = apply.mock.calls[0]![0] as Extract<EditOp, { op: 'batch' }>;
    expect(op.op).toBe('batch');
    expect(op.args.ops).toHaveLength(2);
  });

  it('centres one object on the slide', async () => {
    // Arrange
    const { apply, arrange } = controller([box('need3', 330, 400)]);
    // Act
    await arrange.run({ kind: 'align', edge: 'center', to: 'slide' });
    // Assert
    expect(apply.mock.calls[0]![0]).toEqual({ op: 'setStyle', args: { id: 'need3', style: expect.objectContaining({ left: 760 }) } });
  });

  it.each([
    { why: 'a bad edge', c: { kind: 'align', edge: 'diagonal' as AlignEdge, to: 'selection' }, first: 'a', key: 'status', text: /diagonal/ },
    { why: 'too few objects', c: { kind: 'distribute', axis: 'vertical' }, first: 'a', key: 'status', text: /^Select at least 3 objects/ },
    { why: 'an address', c: { kind: 'align', edge: 'right', to: 'selection' }, first: 'g>div', key: 'error', text: /^Could not align:/ },
  ] as const)('refuses $why without applying', async ({ c, first, key, text }) => {
    // Arrange
    const { store, apply, arrange } = controller([box(first, 0), box('b', 300)]);
    // Act
    const ok = await arrange.run(c);
    // Assert
    expect(ok).toBe(false);
    expect(apply).not.toHaveBeenCalled();
    expect(store.state[key]).toMatch(text);
  });

  it.each([
    { why: 'no readable answer', items: null, text: 'Could not read the selected objects.' },
    { why: 'too few movable members', items: [box('a', 0), box('b', 300), { ...box('c', 600), movable: false }], text: 'Only 2 of these objects can be moved.' },
  ])('says why when there is $why', async ({ items, text }) => {
    // Arrange
    const { store, apply, arrange } = controller(items);
    // Act
    const ok = await arrange.run({ kind: 'distribute', axis: 'horizontal' });
    // Assert
    expect(ok).toBe(false);
    expect(apply).not.toHaveBeenCalled();
    expect(store.state.status).toBe(text);
  });

  it('drops a second run while the first is applying', async () => {
    // Arrange
    const { apply, arrange } = controller([box('a', 0), box('b', 300)]);
    // Act
    const runs = await Promise.all([arrange.run({ kind: 'align', edge: 'left', to: 'selection' }), arrange.run({ kind: 'align', edge: 'left', to: 'selection' })]);
    // Assert
    expect(runs).toEqual([true, false]);
    expect(apply).toHaveBeenCalledTimes(1);
  });
});

describe('lock and unlock', () => {
  const row = (id: string, locked: boolean): LayerRowView => ({ id, parent: null, depth: 0, tag: 'div', label: id, made: null, locked, range: '', visible: [] });
  const lockItem = (s: AppState) => (layoutMenu(host, s).format ?? []).find((i) => i.accelerator === LOCK_ACCELERATOR);
  const lockedSet = (n: number): AppState => {
    const s = selected(n), lock = (i: SelectionItem) => ({ ...i, locked: true });
    return { ...s, editing: { ...s.editing, selection: s.editing.selection && lock(s.editing.selection), multi: s.editing.multi.map(lock) } };
  };

  it('accepts layout.lock for the selection or for ids, never an address', () => {
    // Assert
    expect(commandSchema.safeParse({ type: 'layout.lock', locked: true }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'layout.lock', locked: false, ids: ['a', 'b'] }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'layout.lock', locked: true, ids: ['g1>div.t'] }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'layout.lock' }).success).toBe(false);
  });

  it('labels the Ctrl+L item after the selection', () => {
    // Assert
    expect(lockItem(initialState)).toMatchObject({ label: 'Lock', enabled: false });
    expect(lockItem(selected(2))).toMatchObject({ label: 'Lock', enabled: true });
    expect(lockItem(lockedSet(1))).toMatchObject({ label: 'Unlock', enabled: true });
    expect(lockItem(lockedSet(2))).toMatchObject({ label: 'Unlock', enabled: true });
  });

  it('offers Lock, not Unlock, when only an ancestor carries data-locked', () => {
    // Arrange
    const s = lockedSet(1), id = s.editing.selection?.id ?? '';
    const withRow = (locked: boolean): AppState => ({ ...s, layers: { ...s.layers, rows: [row(id, locked)] } });
    // Assert
    expect(lockItem(withRow(false))).toMatchObject({ label: 'Lock' });
    expect(lockItem(withRow(true))).toMatchObject({ label: 'Unlock' });
  });

  it('skips ids already as asked and refuses when none is left, so no empty undo step', async () => {
    // Arrange
    const { store, apply, arrange } = controller([]);
    store.patch('layers', { rows: [row('a', true), row('b', false)] });
    // Act
    const runs = [await arrange.lock(false, ['b']), await arrange.lock(true)];
    // Assert
    expect(runs).toEqual([false, true]);
    expect(store.state.status).toBe('Not locked itself: unlock the object that contains it.');
    expect(apply.mock.calls.map((c) => c[0])).toEqual([lockOp(['b'], true)]);
  });

  it('is one batch of data-locked setAttr for two objects', async () => {
    // Arrange
    const { apply, arrange } = controller([]);
    // Act
    const ok = await arrange.lock(true);
    await arrange.lock(false, ['c']);
    // Assert
    expect(ok).toBe(true);
    expect(apply.mock.calls.map((c) => c[0])).toEqual([
      { op: 'batch', args: { title: 'Lock', ops: [
        { op: 'setAttr', args: { id: 'a', name: 'data-locked', value: true } }, { op: 'setAttr', args: { id: 'b', name: 'data-locked', value: true } },
      ] } },
      lockOp(['c'], false),
    ]);
    expect(lockOp(['c'], false)).toEqual({ op: 'batch', args: { title: 'Unlock', ops: [{ op: 'setAttr', args: { id: 'c', name: 'data-locked', value: null } }] } });
  });

  it('refuses an address or an empty selection without applying', async () => {
    // Arrange
    const { store, apply, arrange } = controller([]);
    // Act
    const runs = [await arrange.lock(true, ['g>div']), await arrange.lock(true, [])];
    // Assert
    expect(runs).toEqual([false, false]);
    expect(apply).not.toHaveBeenCalled();
    expect(store.state.status).toBe('Select an object with an id to lock it.');
  });
});

describe('the layout.lock handler', () => {
  afterEach(() => setObjectEditHandler(null));
  function install(fieldFocused: boolean) {
    const store = new Store<AppState>(initialState);
    const apply = vi.fn(async (_op: EditOp) => ({}) as never);
    const handlers = new Map<string, (m: unknown) => Promise<void>>();
    const commands = { on(type: string, h: (m: unknown) => Promise<void>) { handlers.set(type, h); return commands; } };
    const editing = { editable: true, selectedIds: () => ['a'], apply, selectObject: () => {}, selectMany: () => {} };
    const app = { store, editing, canvas: { overlay: undefined }, talk: { addHooks: () => {} }, commands, debug: () => {} } as unknown as App;
    setObjectEditHandler({ run: async () => {}, textFieldFocused: async () => fieldFocused, focusedElsewhere: () => false });
    installLayout(app);
    return { apply, lock: (m: object) => handlers.get('layout.lock')!({ type: 'layout.lock', ...m }) };
  }

  it('ignores Ctrl+L on the selection while a text field has the focus, but not a Layers padlock', async () => {
    // Arrange
    const { apply, lock } = install(true);
    // Act
    await lock({ locked: true });
    await lock({ locked: true, ids: ['b'] });
    // Assert
    expect(apply.mock.calls.map((c) => c[0])).toEqual([lockOp(['b'], true)]);
  });

  it('locks the selection when the canvas has the focus', async () => {
    // Arrange
    const { apply, lock } = install(false);
    // Act
    await lock({ locked: true });
    // Assert
    expect(apply.mock.calls.map((c) => c[0])).toEqual([lockOp(['a'], true)]);
  });
});
