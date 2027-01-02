// The diagram feature skeleton: its commands register, and its menu items are present but
// disabled until drawings are enabled (C1.6b).
import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';

vi.mock('electron', () => ({ Menu: {} }));

const { commandSchema } = await import('../src/shared/commands.ts');
const { initialState } = await import('../src/shared/state.ts');
const { CommandRegistry } = await import('../src/main/commands.ts');
const { installDiagram } = await import('../src/main/diagram/install.ts');
const { diagramMenu, DIAGRAM_MENU_LABELS } = await import('../src/main/diagram/menu.ts');
const { menuTemplate } = await import('../src/main/menu.ts');

const host = { store: { state: initialState, subscribe: () => () => {} }, dispatch: async () => {} };

describe('diagram commands', () => {
  it.each([{ type: 'diagram.enterDrawing' }, { type: 'diagram.leaveDrawing' }])('accepts $type', (cmd) => {
    // Act
    const parsed = commandSchema.safeParse(cmd);
    // Assert
    expect(parsed.success).toBe(true);
  });

  it('registers a handler for each command', async () => {
    // Arrange
    const commands = new CommandRegistry();
    // Act
    installDiagram({ commands, editing: {} as never });
    // Assert
    expect(commands.has('diagram.enterDrawing')).toBe(true);
    expect(commands.has('diagram.leaveDrawing')).toBe(true);
    await expect(commands.dispatch({ type: 'diagram.enterDrawing' })).resolves.toBeUndefined();
    await expect(commands.dispatch({ type: 'diagram.leaveDrawing' })).resolves.toBeUndefined();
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

  it('merges the items into the application Edit menu', () => {
    // Act
    const edit = menuTemplate(host, initialState).find((m) => m.label === '&Edit');
    const labels = (edit?.submenu as MenuItemConstructorOptions[]).map((i) => i.label);
    // Assert
    expect(labels).toEqual(expect.arrayContaining([...DIAGRAM_MENU_LABELS]));
  });
});
