import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { menuTemplate, type MenuHost } from '../src/main/menu.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import type { Command } from '../src/shared/commands.ts';

vi.mock('electron', () => ({ Menu: {} }));

function host(state: AppState): MenuHost & { sent: Command[] } {
  const sent: Command[] = [];
  return { sent, store: { state, subscribe: () => () => {} }, dispatch: async (c) => { sent.push(c); } };
}

const withTalk = (): AppState => ({
  ...initialState,
  document: { ...initialState.document, talk: { root: '/t', name: 't', displayName: 't', kind: 'beatFormat', isPackage: true } },
});

function viewItem(h: MenuHost, label: string): MenuItemConstructorOptions | undefined {
  const view = menuTemplate(h, h.store.state).find((m) => m.label === '&View');
  return (view?.submenu as MenuItemConstructorOptions[]).find((i) => i.label === label);
}

describe('animations menu', () => {
  it('adds Show Animations to the View menu, dispatching animations.show', () => {
    const h = host(withTalk());
    const show = viewItem(h, 'Show Animations');
    expect(show?.enabled).toBe(true);
    (show?.click as () => void)();
    expect(h.sent).toEqual([{ type: 'animations.show' }]);
  });

  it('disables Show Animations without a talk', () => {
    expect(viewItem(host(initialState), 'Show Animations')?.enabled).toBe(false);
  });
});
