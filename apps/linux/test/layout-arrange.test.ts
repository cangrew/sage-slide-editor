// The layout feature: its commands and the Format > Arrange submenu.
import { describe, expect, it } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { menuTemplate } from '../src/main/menu.ts';
import { layoutMenu } from '../src/main/layout/menu.ts';
import type { MenuHost } from '../src/main/menu-types.ts';
import { commandSchema } from '../src/shared/commands.ts';
import { initialState } from '../src/shared/state.ts';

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

describe('the Format > Arrange submenu', () => {
  it('is contributed to Format, empty and disabled', () => {
    // Act
    const format = layoutMenu(host, initialState).format ?? [];
    // Assert
    const arrange = format.find((i) => i.label === 'Arrange');
    expect(arrange?.enabled).toBe(false);
    expect(arrange?.submenu).toEqual([]);
  });

  it('starts its Format group with a separator', () => {
    // Act
    const format = layoutMenu(host, initialState).format ?? [];
    // Assert
    expect(format[0]).toEqual({ type: 'separator' });
  });

  it('renders in the application menu', () => {
    // Act
    const format = menuTemplate(host, initialState).find((m) => m.label === 'F&ormat');
    // Assert
    const items = (format?.submenu ?? []) as MenuItemConstructorOptions[];
    // Build's Arrange submenu (A8.5) comes first; the layout placeholder follows it.
    expect(items.filter((i) => i.label === 'Arrange').at(-1)?.enabled).toBe(false);
  });
});
