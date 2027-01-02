// The diagram feature: its commands register, and its menu items are enabled by the selection
// and the entered drawing (the scope). The connector tool arms from Insert > Connector and the
// build toolbar; a drag that attaches no end is the arrow tool's place.
import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';

vi.mock('electron', () => ({ Menu: {} }));
// The toolbar's renderer store: a state the tests set, and the commands it sends.
const toolbar = vi.hoisted(() => ({ state: undefined as unknown, sent: [] as unknown[] }));
vi.mock('../src/renderer/src/store.ts', () => ({ useAppState: () => toolbar.state, send: (c: unknown) => { toolbar.sent.push(c); } }));

const { commandSchema } = await import('../src/shared/commands.ts');
const { initialState } = await import('../src/shared/state.ts');
type AppState = typeof initialState;
const { CommandRegistry } = await import('../src/main/commands.ts');
const { installDiagram } = await import('../src/main/diagram/install.ts');
const { diagramMenu, DIAGRAM_MENU_LABELS } = await import('../src/main/diagram/menu.ts');
const { menuTemplate } = await import('../src/main/menu.ts');

const { diagramMenuKey } = await import('../src/main/diagram/menu.ts');
const { ConnectorTool } = await import('../src/renderer/src/canvas/BuildToolbar.tsx');
const { routePlace } = await import('../src/main/build/install.ts');
const { editingHarness, settle } = await import('./helpers/editing-harness.ts');
const { BAD_CONNECT_ID_STATUS, SAME_TARGET_STATUS } = await import('../src/main/canvas/editing-controller.ts');
type ToolButton = { props: { disabled?: boolean; 'aria-pressed'?: boolean; 'data-testid'?: string; onClick?: () => void } };

const host = { store: { state: initialState, subscribe: () => () => {} }, dispatch: async () => {} };
const SELECTED = { id: 'dia', tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: false };
const withEditing = (p: Partial<AppState['editing']>): AppState => ({ ...initialState, editing: { ...initialState.editing, canEdit: true, ...p } });
const enabled = (s: AppState) => (diagramMenu(host, s).edit ?? []).map((i) => i.enabled);

describe('diagram commands', () => {
  it.each([{ type: 'diagram.enterDrawing' }, { type: 'diagram.leaveDrawing' }])('accepts $type', (cmd) => {
    // Act
    const parsed = commandSchema.safeParse(cmd);
    // Assert
    expect(parsed.success).toBe(true);
  });

  it('registers a handler for each command, which asks the editing controller', async () => {
    // Arrange
    const commands = new CommandRegistry();
    const asked: string[] = [];
    const editing = { enterDrawing: async () => { asked.push('enter'); }, leaveDrawing: async () => { asked.push('leave'); }, onConnect: () => {} };
    // Act
    installDiagram({ commands, editing } as unknown as Parameters<typeof installDiagram>[0]);
    // Assert
    expect(commands.has('diagram.enterDrawing')).toBe(true);
    expect(commands.has('diagram.leaveDrawing')).toBe(true);
    await expect(commands.dispatch({ type: 'diagram.enterDrawing' })).resolves.toBeUndefined();
    await expect(commands.dispatch({ type: 'diagram.leaveDrawing' })).resolves.toBeUndefined();
    expect(asked).toEqual(['enter', 'leave']);
  });
});

describe('diagram menu', () => {
  it('adds Enter Drawing and Leave Drawing to Edit, disabled, with no bare accelerator', () => {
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
    expect(enabled(state)).toEqual([true, false]);
  });

  it('enables Leave Drawing, not Enter Drawing, inside a drawing', () => {
    // Act
    const state = withEditing({ selection: { ...SELECTED, id: 'dia>svg>rect' }, scope: 'dia>svg' });
    // Assert
    expect(enabled(state)).toEqual([false, true]);
  });

  it('disables both without editing, without a selection, or while text is edited', () => {
    // Assert
    expect(enabled({ ...initialState, editing: { ...initialState.editing, selection: SELECTED, scope: 'dia>svg' } })).toEqual([false, false]);
    expect(enabled(withEditing({}))).toEqual([false, false]);
    expect(enabled(withEditing({ selection: SELECTED, textEditing: 'dia' }))).toEqual([false, false]);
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

describe('the connector tool', () => {
  const HOLD = { index: 7, at: 41, label: 'd4c', backup: false, chapter: 'tools', beat: 'tools.d4c' };
  const ENDS = { x1: 1500, y1: 200, x2: 1200, y2: 300 };
  const insertable = (tool: AppState['editing']['tool'] = null, playing = false): AppState => ({
    ...initialState,
    document: { ...initialState.document, holds: [HOLD] },
    editing: { ...initialState.editing, canEdit: true, tool },
    playback: { ...initialState.playback, selectedHold: 7, playing },
  });
  const connector = (s: AppState) => {
    const sent: unknown[] = [];
    const h = { ...host, store: { ...host.store, state: s }, dispatch: async (c: unknown) => { sent.push(c); } } as unknown as typeof host;
    const item = (diagramMenu(h, s).insert ?? []).find((i) => i.label === 'Connector');
    (item?.click as ((m: { checked: boolean }) => void) | undefined)?.({ checked: false });
    return { item, sent };
  };

  it('is accepted by layout.tool', () => {
    // Assert
    expect(commandSchema.safeParse({ type: 'layout.tool', kind: 'connect' }).success).toBe(true);
  });

  it('adds Insert > Connector, enabled like the other inserts, which arms the connect tool', () => {
    // Act
    const { item, sent } = connector(insertable());
    // Assert
    expect(item).toMatchObject({ type: 'checkbox', checked: false, enabled: true });
    expect(sent).toEqual([{ type: 'layout.tool', kind: 'connect' }]);
    expect(connector(initialState).item?.enabled).toBe(false);
    expect(connector({ ...insertable(), playback: { ...insertable().playback, selectedHold: null } }).item?.enabled).toBe(false);
  });

  it('shows Connector checked while armed, still enabled while inserting is off, and choosing it disarms', () => {
    // Act
    const { item, sent } = connector(insertable('connect', true));
    // Assert
    expect(item).toMatchObject({ checked: true, enabled: true });
    expect(sent).toEqual([{ type: 'layout.tool', kind: null }]);
    expect(connector(insertable('box')).item?.checked).toBe(false);
    expect(diagramMenuKey(insertable('connect'))).not.toEqual(diagramMenuKey(insertable()));
    expect(diagramMenuKey(insertable())).not.toEqual(diagramMenuKey(withEditing({})));
  });

  it('keeps Insert > Arrow as the arrow insert', () => {
    // Act
    const insert = menuTemplate(host, insertable()).find((m) => m.label === '&Insert')?.submenu as MenuItemConstructorOptions[];
    // Assert
    expect(insert.filter((i) => i.label === 'Arrow' || i.label === 'Connector').map((i) => i.label)).toEqual(['Arrow', 'Connector']);
  });

  it('puts a Connector button in the build toolbar, enabled like the Insert menu item', () => {
    // Arrange
    toolbar.state = insertable();
    toolbar.sent = [];
    // Act
    const button = ConnectorTool() as unknown as ToolButton;
    button.props.onClick?.();
    toolbar.state = insertable('connect', true);
    const armed = ConnectorTool() as unknown as ToolButton;
    armed.props.onClick?.();
    toolbar.state = insertable(null, true);
    const off = ConnectorTool() as unknown as ToolButton;
    // Assert
    expect(button.props).toMatchObject({ 'data-testid': 'build.tool.connect', disabled: false, 'aria-pressed': false });
    expect(armed.props).toMatchObject({ disabled: false, 'aria-pressed': true });
    expect(off.props.disabled).toBe(true);
    expect(toolbar.sent).toEqual([{ type: 'layout.tool', kind: 'connect' }, { type: 'layout.tool', kind: null }]);
  });

  it('sends a free drag (the arrow place) to the place handler with its endpoints, and a box place is ignored', async () => {
    // Arrange
    const h = editingHarness();
    (h.bridge as unknown as { setTool: () => Promise<boolean> }).setTool = async () => true;
    const placed: unknown[] = [];
    h.ctl.onPlace((p) => placed.push(p));
    await h.ctl.setTool('connect');
    h.ctl.canvasMessage({ kind: 'canvas', type: 'place', tool: 'box', root: 's1', box: { left: 0, top: 0, width: 10, height: 10 } });
    // Act
    h.ctl.canvasMessage({ kind: 'canvas', type: 'place', tool: 'arrow', root: 's1', ...ENDS });
    await settle();
    const routed: unknown[] = [];
    for (const p of placed) await routePlace({ placeArrow: async (root, ends) => { routed.push([root, ends]); return true; }, placeAt: async () => false }, p as never);
    // Assert
    expect(h.store.state.editing.tool).toBeNull();
    expect(placed).toEqual([{ type: 'place', tool: 'arrow', root: 's1', ...ENDS }]);
    expect(routed).toEqual([['s1', { type: 'place', tool: 'arrow', root: 's1', ...ENDS }]]);
  });

  it.each([
    ['same-target', SAME_TARGET_STATUS],
    ['bad-id', BAD_CONNECT_ID_STATUS],
  ])('clears the armed tool and says why when the overlay refuses a %s draw', async (reason, status) => {
    // Arrange
    const h = editingHarness();
    (h.bridge as unknown as { setTool: () => Promise<boolean> }).setTool = async () => true;
    await h.ctl.setTool('connect');
    // Act
    h.ctl.canvasMessage({ kind: 'canvas', type: 'refused', id: 'c4-eye', reason });
    await settle();
    // Assert
    expect(h.store.state.editing.tool).toBeNull();
    expect(h.store.state.status).toBe(status);
  });
});
