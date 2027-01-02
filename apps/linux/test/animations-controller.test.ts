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
  const client = {
    call: async (method: string, schema: { parse(v: unknown): unknown }) => { calls.push(method); return schema.parse(await reply()); },
  };
  const focusHandlers: (() => void)[] = [];
  const window = { on: (event: string, fn: () => void) => { if (event === 'focus') focusHandlers.push(fn); }, focus: () => {} };
  const app = {
    store: new Store(initialState), commands: new CommandRegistry(), window,
    talk: { addHooks: (h: TalkHooks) => hooks.push(h) },
    sidecar: { current: { client } },
  } as unknown as App;
  installAnimations(app);
  const emit = (fn: (h: TalkHooks) => void) => hooks.forEach(fn);
  const focus = () => focusHandlers.forEach((fn) => fn());
  return { app, calls, emit, focus };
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
    const { calls, emit } = fakeApp(async () => listed);
    emit((h) => h.opened?.(folder, film));
    await settle();
    emit((h) => h.restarted?.());
    await settle();
    expect(calls).toEqual(['presets.list', 'presets.list']);
  });

  it('does not load on restart or reload while a read-only film is open', async () => {
    const { app, calls, emit } = fakeApp(async () => listed);
    app.store.patch('document', { talk: { root: '/t', name: 't', displayName: 't', kind: 'legacy', isPackage: false } });
    emit((h) => h.opened?.({ root: '/t', kind: 'legacy' } as never, { ...film, readOnly: true }));
    emit((h) => h.restarted?.());
    await app.commands.dispatch({ type: 'animations.reload' });
    await settle();
    expect(calls).toEqual([]);
    expect(app.store.state.animations.catalog).toEqual([]);
  });

  it('does not refill the catalog on reload after the talk closes', async () => {
    const { app, calls, emit } = fakeApp(async () => listed);
    emit((h) => h.opened?.(folder, film));
    await settle();
    emit((h) => h.closed?.());
    await app.commands.dispatch({ type: 'animations.reload' });
    await settle();
    expect(calls).toEqual(['presets.list']);
    expect(app.store.state.animations.catalog).toEqual([]);
  });

  it('drops the stale catalog when the sidecar is gone', async () => {
    const { app, emit } = fakeApp(async () => listed);
    emit((h) => h.opened?.(folder, film));
    await settle();
    (app.sidecar as { current: unknown }).current = null;
    await app.commands.dispatch({ type: 'animations.reload' });
    expect(app.store.state.animations).toMatchObject({ catalog: [], selectedId: null, status: 'The sidecar is not running.' });
  });

  it('puts a malformed presets.list reply in status', async () => {
    const bad = { ...listed, presets: [{ ...listed.presets[0], scope: 'bogus' }] };
    const { app, emit } = fakeApp(async () => bad);
    emit((h) => h.opened?.(folder, film));
    await settle();
    expect(app.store.state.animations.catalog).toEqual([]);
    expect(app.store.state.animations.status).toBeTruthy();
  });

  it('clears the catalog when the talk closes, dropping a reply still in flight', async () => {
    let resolve: (v: unknown) => void = () => {};
    const { app, emit } = fakeApp(() => new Promise((r) => { resolve = r; }));
    app.store.patch('animations', { selectedId: 'pop', catalog: [{ id: 'pop', name: 'Pop', category: 'emphasis', scope: 'talk', description: null, made: null }] });
    emit((h) => h.opened?.(folder, film));
    emit((h) => h.closed?.());
    resolve(listed);
    await settle();
    expect(app.store.state.animations).toMatchObject({ catalog: [], selectedId: null, loading: false, status: null });
  });

  it('reloads on talk.changed touching talk.json, on Claude turn end and on focus', async () => {
    const { calls, emit, focus } = fakeApp(async () => listed);
    emit((h) => h.opened?.(folder, film));
    await settle();
    emit((h) => h.changedExternally?.({ paths: ['beats/intro.html'], source: 'external' }));
    emit((h) => h.changedExternally?.({ paths: ['talk.json'], source: 'external' }));
    await settle();
    emit((h) => h.notification?.('claude.delta', { text: 'hi' }));
    emit((h) => h.notification?.('claude.result', { ok: true }));
    await settle();
    focus();
    await settle();
    expect(calls).toEqual(['presets.list', 'presets.list', 'presets.list', 'presets.list']);
  });

  it("flags new talk-scope ids as New from Claude only after a talk.changed of author claude", async () => {
    let reply = listed;
    const { app, emit } = fakeApp(async () => reply);
    emit((h) => h.opened?.(folder, film));
    await settle();
    const swing = { id: 'swing', scope: 'talk', name: 'Swing', category: 'entrance', dur: 0.6, made: 'claude' };
    const drop = { id: 'drop', scope: 'talk', name: 'Drop', category: 'entrance', dur: 0.4 };
    reply = { ...listed, presets: [...listed.presets, drop] };
    emit((h) => h.changedExternally?.({ paths: ['talk.json'], source: 'external' }));
    await settle();
    expect(app.store.state.animations.newFromClaude).toEqual([]);
    reply = { ...listed, presets: [...listed.presets, drop, swing] };
    emit((h) => h.changedExternally?.({ paths: ['talk.json'], source: 'claude' }));
    await settle();
    expect(app.store.state.animations.newFromClaude).toEqual(['swing']);
    expect(app.store.state.animations.catalog.find((c) => c.id === 'swing')).toMatchObject({ made: 'claude' });
    emit((h) => h.closed?.());
    expect(app.store.state.animations.newFromClaude).toEqual([]);
  });

  const swingPreset = { id: 'swing', scope: 'talk', name: 'Swing', category: 'entrance', dur: 0.6, made: 'claude' };
  const withSwing = { ...listed, presets: [...listed.presets, swingPreset] };

  it('flags nothing old when the load at open failed', async () => {
    let fail = true;
    const { app, emit } = fakeApp(async () => { if (fail) throw new Error('transient'); return withSwing; });
    emit((h) => h.opened?.(folder, film));
    await settle();
    fail = false;
    emit((h) => h.changedExternally?.({ paths: ['talk.json'], source: 'claude' }));
    await settle();
    expect(app.store.state.animations.newFromClaude).toEqual([]);
  });

  it('drops a flag once its preset leaves talk.json', async () => {
    let reply: unknown = listed;
    const { app, emit } = fakeApp(async () => reply);
    emit((h) => h.opened?.(folder, film));
    await settle();
    reply = withSwing;
    emit((h) => h.changedExternally?.({ paths: ['talk.json'], source: 'claude' }));
    await settle();
    expect(app.store.state.animations.newFromClaude).toEqual(['swing']);
    reply = listed;
    emit((h) => h.changedExternally?.({ paths: ['talk.json'], source: 'external' }));
    await settle();
    expect(app.store.state.animations.newFromClaude).toEqual([]);
  });

  it("flags Claude's new preset when the turn-end reload lists it before the talk.changed", async () => {
    let reply: unknown = listed;
    const { app, emit } = fakeApp(async () => reply);
    emit((h) => h.opened?.(folder, film));
    await settle();
    reply = withSwing;
    emit((h) => h.notification?.('claude.result', { ok: true }));
    await settle();
    expect(app.store.state.animations.newFromClaude).toEqual(['swing']);
  });

  it('keeps the session flags while the sidecar is briefly gone', async () => {
    let reply: unknown = listed;
    const { app, emit, focus } = fakeApp(async () => reply);
    emit((h) => h.opened?.(folder, film));
    await settle();
    reply = withSwing;
    emit((h) => h.changedExternally?.({ paths: ['talk.json'], source: 'claude' }));
    await settle();
    const sidecar = app.sidecar as { current: unknown };
    const current = sidecar.current;
    sidecar.current = undefined;
    focus();
    sidecar.current = current;
    focus();
    await settle();
    expect(app.store.state.animations.newFromClaude).toEqual(['swing']);
  });

  it('puts a failed presets.list in status', async () => {
    const { app, emit } = fakeApp(async () => { throw new Error('sidecar gone'); });
    emit((h) => h.opened?.(folder, film));
    await settle();
    expect(app.store.state.animations).toMatchObject({ loading: false, catalog: [] });
    expect(app.store.state.animations.status).toContain('sidecar gone');
  });
});
