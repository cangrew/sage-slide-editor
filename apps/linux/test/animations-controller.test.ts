import { describe, expect, it, vi } from 'vitest';
import { initialState } from '../src/shared/state.ts';
import type { App } from '../src/main/app.ts';
import type { TalkHooks } from '../src/main/talk/talk-controller.ts';
import { Store } from '../src/main/state/store.ts';
import { CommandRegistry } from '../src/main/commands.ts';
import { installAnimations } from '../src/main/animations/install.ts';

vi.mock('electron', () => ({}));

const folder = { root: '/t', kind: 'beatFormat' } as const;
const film = { path: '/t/build/index.html', root: '/t', readOnly: false };
const listed = {
  presets: [
    { id: 'fade-in', scope: 'builtin', name: 'Fade In', category: 'entrance', dur: 0.5 },
    { id: 'pop', scope: 'talk', name: 'Pop', category: 'emphasis', dur: 0.3, description: 'A pop' },
  ],
  problems: [], notes: [],
};

function fakeApp(reply: () => Promise<unknown>) {
  const hooks: TalkHooks[] = [];
  const calls: string[] = [];
  const client = { call: async (method: string) => { calls.push(method); return reply() as Promise<never>; } };
  const app = {
    store: new Store(initialState), commands: new CommandRegistry(), window: null,
    talk: { addHooks: (h: TalkHooks) => hooks.push(h) },
    sidecar: { current: { client } },
  } as unknown as App;
  installAnimations(app);
  const emit = (fn: (h: TalkHooks) => void) => hooks.forEach(fn);
  return { app, calls, emit };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('animations catalog loading', () => {
  it('loads presets.list into the catalog when a talk opens', async () => {
    const { app, calls, emit } = fakeApp(async () => listed);
    emit((h) => h.opened?.(folder, film));
    expect(app.store.state.animations.loading).toBe(true);
    await settle();
    expect(calls).toEqual(['presets.list']);
    expect(app.store.state.animations).toMatchObject({
      loading: false, status: null,
      catalog: [
        { id: 'fade-in', name: 'Fade In', category: 'entrance', scope: 'builtin', description: null },
        { id: 'pop', name: 'Pop', category: 'emphasis', scope: 'talk', description: 'A pop' },
      ],
    });
  });

  it('reloads the catalog when the sidecar restarts', async () => {
    const { app, calls, emit } = fakeApp(async () => listed);
    app.store.patch('document', { talk: { root: '/t', name: 't', displayName: 't', kind: 'beatFormat', isPackage: true } });
    emit((h) => h.restarted?.());
    await settle();
    expect(calls).toEqual(['presets.list']);
  });

  it('clears the catalog when the talk closes, dropping a reply still in flight', async () => {
    let resolve: (v: unknown) => void = () => {};
    const { app, emit } = fakeApp(() => new Promise((r) => { resolve = r; }));
    app.store.patch('animations', { selectedId: 'pop', catalog: [{ id: 'pop', name: 'Pop', category: 'emphasis', scope: 'talk', description: null }] });
    emit((h) => h.opened?.(folder, film));
    emit((h) => h.closed?.());
    resolve(listed);
    await settle();
    expect(app.store.state.animations).toMatchObject({ catalog: [], selectedId: null, loading: false, status: null });
  });

  it('puts a failed presets.list in status', async () => {
    const { app, emit } = fakeApp(async () => { throw new Error('sidecar gone'); });
    emit((h) => h.opened?.(folder, film));
    await settle();
    expect(app.store.state.animations).toMatchObject({ loading: false, catalog: [] });
    expect(app.store.state.animations.status).toContain('sidecar gone');
  });
});
