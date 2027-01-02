import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { canvasObject } from '@sage/app-core/inspector-canvas';
import { menuTemplate, type MenuHost } from '../src/main/menu.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import type { Command } from '../src/shared/commands.ts';
import type { App } from '../src/main/app.ts';
import { Store } from '../src/main/state/store.ts';
import { CommandRegistry } from '../src/main/commands.ts';
import { installAnimations } from '../src/main/animations/install.ts';

vi.mock('electron', () => ({ Menu: {} }));

function host(state: AppState): MenuHost & { sent: Command[] } {
  const sent: Command[] = [];
  return { sent, store: { state, subscribe: () => () => {} }, dispatch: async (c) => { sent.push(c); } };
}

const withTalk = (): AppState => ({
  ...initialState,
  document: { ...initialState.document, talk: { root: '/t', name: 't', displayName: 't', kind: 'beatFormat', isPackage: true } },
});

function viewItem(h: MenuHost, label: string, menu = '&View'): MenuItemConstructorOptions | undefined {
  const view = menuTemplate(h, h.store.state).find((m) => m.label === menu);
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

  it('adds Format > Add Animation..., opening the gallery', () => {
    const h = host(withTalk());
    const add = viewItem(h, 'Add Animation...', 'F&ormat');
    expect(add?.accelerator).toBe('CmdOrCtrl+Shift+A');
    (add?.click as () => void)();
    expect(h.sent).toEqual([{ type: 'animations.show', gallery: true }]);
    expect(viewItem(host(initialState), 'Add Animation...', 'F&ormat')?.enabled).toBe(false);
  });

  it('enables Format > Animation Painter only when the canvas can edit a selection', () => {
    const painterItem = (canEdit: boolean) => {
      const s = withTalk();
      const h = host({ ...s, editing: { ...s.editing, canEdit, selection: canvasObject({ id: 'need1' }) } });
      const format = menuTemplate(h, h.store.state).find((m) => m.label === 'F&ormat');
      return (format?.submenu as MenuItemConstructorOptions[]).find((i) => i.label === 'Animation Painter');
    };
    expect(painterItem(true)?.enabled).toBe(true);
    expect(painterItem(false)?.enabled).toBe(false);
  });

  it('disables Show Animations without a talk', () => {
    expect(viewItem(host(initialState), 'Show Animations')?.enabled).toBe(false);
  });
});

describe('installAnimations', () => {
  function fakeApp(state: AppState): App {
    return {
      store: new Store(state), commands: new CommandRegistry(), window: null, talk: { addHooks: () => undefined },
      watchKeys: () => undefined,
    } as unknown as App;
  }

  it('animations.show without a talk leaves shown alone', async () => {
    const app = fakeApp(initialState);
    installAnimations(app);
    await app.commands.dispatch({ type: 'animations.show' });
    expect(app.store.state.animations.shown).toBe(0);
  });

  it('animations.show with a talk bumps shown', async () => {
    const app = fakeApp(withTalk());
    installAnimations(app);
    await app.commands.dispatch({ type: 'animations.show' });
    expect(app.store.state.animations.shown).toBe(1);
    await app.commands.dispatch({ type: 'animations.show', gallery: true });
    expect(app.store.state.animations).toMatchObject({ shown: 2, gallery: true });
    await app.commands.dispatch({ type: 'animations.show' });
    expect(app.store.state.animations).toMatchObject({ shown: 3, gallery: false });
  });
});
