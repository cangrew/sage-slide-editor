// The diagram feature: its commands register, and its menu items are enabled by the selection
// and the entered drawing (the scope).
import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import type { CanvasSvgInfo } from '@sage/app-core/inspector-canvas';

vi.mock('electron', () => ({ Menu: {} }));

const { commandSchema } = await import('../src/shared/commands.ts');
const { initialState } = await import('../src/shared/state.ts');
type AppState = typeof initialState;
const { CommandRegistry } = await import('../src/main/commands.ts');
const { installDiagram } = await import('../src/main/diagram/install.ts');
const { diagramMenu, DIAGRAM_MENU_LABELS } = await import('../src/main/diagram/menu.ts');
const { menuTemplate } = await import('../src/main/menu.ts');

const { diagramMenuKey, convertContextItems } = await import('../src/main/diagram/menu.ts');
const { convertArrow } = await import('../src/main/diagram/install.ts');
const { contextMenuItems, registerContextItems } = await import('../src/main/build/context-menu.ts');
const { EDIT_POINTS_STATUS } = await import('../src/main/canvas/editing-controller.ts');
const { editingHarness } = await import('./helpers/editing-harness.ts');

const host = { store: { state: initialState, subscribe: () => () => {} }, dispatch: async () => {} };
const SELECTED = { id: 'dia', tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: false };
const withEditing = (p: Partial<AppState['editing']>): AppState => ({ ...initialState, editing: { ...initialState.editing, canEdit: true, ...p } });
// Picked by label, so items other features add to the Edit menu do not shift the expected order.
const DRAWING_ITEMS = ['Enter Drawing', 'Leave Drawing', 'Edit Points'];
const enabled = (s: AppState) => (diagramMenu(host, s).edit ?? []).filter((i) => DRAWING_ITEMS.includes(i.label ?? '')).map((i) => i.enabled);

describe('diagram commands', () => {
  it.each([{ type: 'diagram.enterDrawing' }, { type: 'diagram.leaveDrawing' }, { type: 'diagram.editPoints' }, { type: 'diagram.editPoints', done: true }])('accepts $type', (cmd) => {
    // Act
    const parsed = commandSchema.safeParse(cmd);
    // Assert
    expect(parsed.success).toBe(true);
  });

  it('registers a handler for each command, which asks the editing controller', async () => {
    // Arrange
    const commands = new CommandRegistry();
    const asked: string[] = [];
    const editing = {
      enterDrawing: async () => { asked.push('enter'); }, leaveDrawing: async () => { asked.push('leave'); },
      editPoints: async (on: boolean) => { asked.push(on ? 'points' : 'done'); }, onConnect: () => {}, onConvert: () => {},
    };
    // Act
    const off = installDiagram({ commands, editing } as unknown as Parameters<typeof installDiagram>[0]);
    off();
    // Assert
    expect(commands.has('diagram.enterDrawing')).toBe(true);
    expect(commands.has('diagram.leaveDrawing')).toBe(true);
    await expect(commands.dispatch({ type: 'diagram.enterDrawing' })).resolves.toBeUndefined();
    await expect(commands.dispatch({ type: 'diagram.leaveDrawing' })).resolves.toBeUndefined();
    await commands.dispatch({ type: 'diagram.editPoints' });
    await commands.dispatch({ type: 'diagram.editPoints', done: true });
    expect(asked).toEqual(['enter', 'leave', 'points', 'done']);
  });
});

describe('diagram menu', () => {
  it('adds Enter Drawing, Leave Drawing and Edit Points to Edit, disabled, with no bare accelerator', () => {
    // Act
    const items = diagramMenu(host, initialState).edit ?? [];
    // Assert
    expect(items.map((i) => i.label)).toEqual([...DIAGRAM_MENU_LABELS]);
    for (const i of items) {
      expect(i.enabled).toBe(false);
      expect(i.accelerator).toBeUndefined();
    }
  });

  it('enables Enter Drawing for a selection outside any drawing', () => {
    // Act
    const state = withEditing({ selection: SELECTED });
    // Assert
    expect(enabled(state)).toEqual([true, false, false]);
  });

  it('enables Leave Drawing, not Enter Drawing, inside a drawing', () => {
    // Act
    const state = withEditing({ selection: { ...SELECTED, id: 'dia>svg>rect' }, scope: 'dia>svg' });
    // Assert
    expect(enabled(state)).toEqual([false, true, false]);
  });

  it('disables both without editing, without a selection, or while text is edited', () => {
    // Assert
    expect(enabled({ ...initialState, editing: { ...initialState.editing, selection: SELECTED, scope: 'dia>svg' } })).toEqual([false, false, false]);
    expect(enabled(withEditing({}))).toEqual([false, false, false]);
    expect(enabled(withEditing({ selection: SELECTED, textEditing: 'dia' }))).toEqual([false, false, false]);
  });

  it('enables Edit Points for a selected path, polyline or polygon outside node mode', () => {
    // Arrange
    const part = (kind: string) => ({ ...SELECTED, id: 'dia>svg>p', svg: { kind } as CanvasSvgInfo });
    const inside = (kind: string, nodes: AppState['editing']['nodes'] = null) => withEditing({ selection: part(kind), scope: 'dia>svg', nodes });
    // Assert
    for (const kind of ['path', 'polyline', 'polygon']) expect(enabled(inside(kind))).toEqual([false, true, true]);
    expect(enabled(inside('rect'))).toEqual([false, true, false]);
    expect(enabled(inside('path', { id: 'dia>svg>p', count: 3, selected: null }))).toEqual([false, true, false]);
    expect(diagramMenuKey(inside('path'))).not.toEqual(diagramMenuKey(inside('path', { id: 'dia>svg>p', count: 3, selected: null })));
  });

  it('rebuilds the menu when the scope or the selection changes', () => {
    // Act
    const none = diagramMenuKey(withEditing({}));
    // Assert
    expect(diagramMenuKey(withEditing({ selection: SELECTED }))).not.toEqual(none);
    expect(diagramMenuKey(withEditing({ selection: SELECTED, scope: 'dia>svg' }))).not.toEqual(diagramMenuKey(withEditing({ selection: SELECTED })));
  });

  it('merges the items into the application Edit menu', () => {
    // Act
    const edit = menuTemplate(host, initialState).find((m) => m.label === '&Edit');
    const labels = (edit?.submenu as MenuItemConstructorOptions[]).map((i) => i.label);
    // Assert
    expect(labels).toEqual(expect.arrayContaining([...DIAGRAM_MENU_LABELS]));
  });
});

describe('node mode messages', () => {
  const canvas = (m: Record<string, unknown>) => ({ kind: 'canvas', ...m });

  it('clears the Edit Points hint when node mode ends', () => {
    // Arrange
    const h = editingHarness();
    h.store.set('status', EDIT_POINTS_STATUS);
    // Act
    h.ctl.canvasMessage(canvas({ type: 'nodes', id: 'p', active: true, count: 3, selected: null }));
    h.ctl.canvasMessage(canvas({ type: 'nodes', id: 'p', active: false, count: 0, selected: null }));
    // Assert
    expect([h.store.state.editing.nodes, h.store.state.status]).toEqual([null, null]);
  });

  it.each(['constructor', '__proto__', 'toString'])('treats refusal reason %j as an ordinary refusal', (reason) => {
    // Arrange
    const h = editingHarness();
    // Act
    h.ctl.canvasMessage(canvas({ type: 'refused', id: 'dia', reason }));
    // Assert
    // The generic refusal wording (block children, or any unknown reason), never a node mode line.
    expect(h.store.state.status).toMatch(/holds other blocks|cannot be edited in place/);
    expect(h.store.state.status).not.toMatch(/split or merged|at least two points/);
  });
});

describe('Convert to Connector', () => {
  const ARROW = { ...SELECTED, id: 'arr', tag: 'svg', cls: 'x-arrow' };
  const PLAN = { to: 'bugchip', anchors: { to: 'left' }, d: 'M 600 300 L 885 500', heads: ['to' as const] };
  const convertItem = (s: AppState) => (diagramMenu(host, s).format ?? []).find((i) => i.label === 'Convert to Connector');
  /** Deps that record each call; the plan is PLAN, or the reason there is none. */
  function deps(state: AppState, plan: typeof PLAN | string = PLAN) {
    const calls: unknown[][] = [], said: string[] = [];
    const op = { op: 'batch' as const, args: { title: 'Convert to Connector', ops: [] } };
    const d = {
      store: { state, set: (_: string, v: string) => { said.push(v); } } as never, editable: () => true, saveText: async () => {},
      compose: async (p: unknown) => { calls.push(['compose', p]); return { op, ids: ['arr'] }; },
      selectAfterReload: (id: string) => { calls.push(['select', id]); return () => {}; },
      apply: async (o: unknown) => { calls.push(['apply', o]); return { changed: [] } as never; },
      convertPlan: async (id: string, drop?: unknown) => { calls.push(['plan', id, drop]); return plan; },
    };
    return { d, calls, said };
  }

  it('the command needs an arrow selected', async () => {
    // Assert: the menu item
    expect(convertItem(withEditing({ selection: SELECTED }))?.enabled).toBe(false);
    expect(convertItem(withEditing({ selection: ARROW, textEditing: 'arr' }))?.enabled).toBe(false);
    expect(convertItem(withEditing({ selection: ARROW }))?.enabled).toBe(true);
    // Act and assert: the handler refuses an id that is not the selected arrow, composing nothing
    const { d, calls, said } = deps(withEditing({ selection: SELECTED }));
    expect(await convertArrow(d, 'arr')).toBe(false);
    expect([calls, said]).toEqual([[], ['Select a free arrow to convert it to a connector.']]);
  });

  it('attaches the selected arrow and applies the composed batch as one edit; a drop goes to the plan', async () => {
    // Arrange
    const { d, calls } = deps(withEditing({ selection: ARROW }));
    const none = deps(withEditing({ selection: ARROW }), 'its plan is not valid (too long)');
    // Act
    const ok = await convertArrow(d, 'arr');
    const refused = await convertArrow(none.d, 'arr', { end: 'to', target: 'bugchip', anchor: 'left' });
    // Assert
    expect([ok, refused]).toEqual([true, false]);
    expect(calls.map((c) => c[0])).toEqual(['plan', 'compose', 'select', 'apply']);
    expect(calls[1]).toEqual(['compose', { intent: 'arrowToConnector', id: 'arr', ...PLAN }]);
    expect(none.calls).toEqual([['plan', 'arr', { end: 'to', target: 'bugchip', anchor: 'left' }]]);
    expect(none.said[0]).toBe('#arr cannot become a connector: its plan is not valid (too long).');
  });

  it('the context menu item is present for x-arrow only', () => {
    // Arrange
    const off = registerContextItems(convertContextItems);
    const labels = (s: AppState) => contextMenuItems(s, false).flatMap((i) => (i.kind === 'action' ? [[i.label, i.enabled, i.command]] : []));
    try {
      // Assert
      // exactly once: installDiagram's own registration is removed, so it does not leak in here
      expect(labels(withEditing({ selection: ARROW })).filter(([l]) => l === 'Convert to Connector')).toEqual([['Convert to Connector', true, { type: 'diagram.convertArrow', id: 'arr' }]]);
      expect(labels(withEditing({ selection: SELECTED })).map(([l]) => l)).not.toContain('Convert to Connector');
    } finally { off(); }
  });
});
