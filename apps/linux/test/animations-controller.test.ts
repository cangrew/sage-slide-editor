import { describe, expect, it, vi } from 'vitest';
import { initialState } from '../src/shared/state.ts';
import type { App } from '../src/main/app.ts';
import type { TalkHooks } from '../src/main/talk/talk-controller.ts';
import { Store } from '../src/main/state/store.ts';
import { CommandRegistry } from '../src/main/commands.ts';
import { installAnimations } from '../src/main/animations/install.ts';
import { commandSchema } from '../src/shared/commands.ts';
import { EditingController } from '../src/main/canvas/editing-controller.ts';
import { CanvasBridge } from '../src/main/canvas/canvas-bridge.ts';
import { parseCanvasMessage } from '@sage/app-core/inspector-canvas';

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

function fakeEditing(store: Store<typeof initialState>, builds: unknown[] | undefined) {
  return {
    suspended: false,
    spineStale: false,
    get editable() { return !store.state.playback.playing && !this.suspended; },
    currentSpine: { locate: (ref: string) => (ref === 'c.b' && builds ? { beat: { builds } } : undefined) },
    apply: vi.fn(async (_op: unknown) => ({ ok: true })),
    selectOnReload: vi.fn((_id: string | undefined) => {}),
    pathListener: undefined as ((m: unknown) => Promise<boolean>) | undefined,
    onPath(fn: (m: unknown) => Promise<boolean>) { this.pathListener = fn; },
    enabled: undefined as ((bridge: unknown) => void) | undefined,
    onOverlayEnabled(fn: (bridge: unknown) => void) { this.enabled = fn; },
  };
}

function fakeBridge() {
  return { showPath: vi.fn(async (..._a: unknown[]) => true), hidePath: vi.fn(() => {}) };
}

function fakeApp(reply: () => Promise<unknown>, builds?: unknown[]) {
  const hooks: TalkHooks[] = [];
  const calls: string[] = [];
  const client = {
    call: async (method: string, schema: { parse(v: unknown): unknown }) => { calls.push(method); return schema.parse(await reply()); },
  };
  const store = new Store(initialState);
  const app = {
    store, commands: new CommandRegistry(), window: null, editing: fakeEditing(store, builds), canvas: { overlay: fakeBridge() },
    talk: { addHooks: (h: TalkHooks) => hooks.push(h) },
    sidecar: { current: { client } },
  } as unknown as App;
  installAnimations(app);
  const emit = (fn: (h: TalkHooks) => void) => hooks.forEach(fn);
  return { app, calls, emit, editing: app.editing as unknown as ReturnType<typeof fakeEditing> };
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

describe('animations controller edits', () => {
  const fade = { sel: '#box', preset: 'fade-in', start: 'beat', t: 0 };
  const pop = { sel: '#title', preset: 'pop', start: 'after', t: 0 };
  const edit = (builds: unknown[]) => fakeApp(async () => listed, builds);
  const applied = (e: { apply: { mock: { calls: unknown[][] } } }) => e.apply.mock.calls.map((c) => c[0]);
  const batch = (title: string, builds: unknown[] | null) =>
    ({ op: 'batch', args: { title, ops: [{ op: 'setBuilds', args: { ref: 'c.b', builds } }] } });

  it('adds a step as one titled setBuilds edit and reselects its element', async () => {
    const { app, editing } = edit([fade]);
    await app.commands.dispatch({ type: 'anim.add', ref: 'c.b', sel: '#box', preset: 'fly-in', params: { from: 'left' } });
    expect(applied(editing)).toEqual([batch('Add Animation', [fade, { sel: '#box', preset: 'fly-in', params: { from: 'left' }, start: 'after', t: 0 }])]);
    expect(editing.selectOnReload).toHaveBeenCalledWith('box');
  });

  it('asks the reload to select the element before the edit can start it', async () => {
    const { app, editing } = edit([fade, pop]);
    app.store.patch('editing', { selection: { id: 'title' } as never });
    await app.commands.dispatch({ type: 'anim.move', ref: 'c.b', from: 0, to: 1 });
    expect(editing.selectOnReload).toHaveBeenCalledWith('box');
    expect(editing.selectOnReload.mock.invocationCallOrder[0]).toBeLessThan(editing.apply.mock.invocationCallOrder[0]!);
  });

  it('cancels the reselection when the edit or its build fails', async () => {
    const { app, editing } = edit([fade]);
    editing.apply.mockResolvedValueOnce(undefined as never).mockResolvedValueOnce({ ok: false } as never);
    await app.commands.dispatch({ type: 'anim.remove', ref: 'c.b', index: 0 });
    await app.commands.dispatch({ type: 'anim.remove', ref: 'c.b', index: 0 });
    expect(editing.selectOnReload.mock.calls).toEqual([['box'], [undefined], ['box'], [undefined]]);
  });

  it('writes a dragged motion path as one Edit Motion Path setBuilds', async () => {
    const route = { sel: '#box', preset: 'path-line', start: 'with', t: 0, params: { points: [[0, 0], [100, 0]] } };
    const { editing } = edit([fade, route]);
    const points = [[0, 0], [120, -40], [200, 0]];
    expect(await editing.pathListener!({ type: 'path', id: 'box', ref: 'c.b', index: 1, points })).toBe(true);
    // Not that step's element: refused, so the canvas drops its redrawn route.
    expect(await editing.pathListener!({ type: 'path', id: 'title', ref: 'c.b', index: 1, points })).toBe(false);
    expect(applied(editing)).toEqual([batch('Edit Motion Path', [fade, { ...route, params: { points } }])]);
  });

  it('shows a selected path row on the canvas, again after a reload, and hides it when cleared', async () => {
    const route = { sel: '#box', preset: 'path-custom', start: 'with', t: 0, return: true, params: { points: [[0, 0], [100, 0]] } };
    const { app, editing } = edit([fade, route]);
    app.store.patch('animations', { catalog: [{ id: 'path-custom', name: 'Custom Path', category: 'path', scope: 'builtin', description: null }] });
    const bridge = (app as unknown as { canvas: { overlay: ReturnType<typeof fakeBridge> } }).canvas.overlay;
    await app.commands.dispatch({ type: 'animations.selectStep', step: { ref: 'c.b', index: 1 } });
    expect(bridge.showPath.mock.calls).toEqual([['box', [[0, 0], [100, 0]], { ref: 'c.b', index: 1, closed: true }]]);
    const reloaded = fakeBridge();
    editing.enabled!(reloaded); // a successful Edit Motion Path reloads the canvas
    expect(reloaded.showPath).toHaveBeenCalledTimes(1);
    await app.commands.dispatch({ type: 'animations.selectStep', step: { ref: 'c.b', index: 0 } }); // a fade: no route
    await app.commands.dispatch({ type: 'animations.selectStep', step: null });
    expect(bridge.hidePath).toHaveBeenCalledTimes(2);
    editing.enabled!(reloaded);
    expect(reloaded.showPath).toHaveBeenCalledTimes(1);
  });

  it('gives the page the ref and index its path messages need to parse', async () => {
    const call = vi.fn(async (_body: string, _args: Record<string, unknown>) => true);
    expect(await new CanvasBridge({ call } as never).showPath('box', [[0, 0], [100, 0]], { ref: 'c.b', index: 1 })).toBe(true);
    const { opts } = call.mock.calls[0]![1] as { opts: { ref: string; index: number; closed: boolean } };
    expect(opts.closed).toBe(false);
    // What canvas.js posts for a drag: {type: 'path', id, ref, index, points} with ref and index from opts.
    const posted = { kind: 'canvas', type: 'path', id: 'box', ref: opts.ref, index: opts.index, points: [[0, 0], [120, 0]] };
    expect(parseCanvasMessage(posted)).toMatchObject({ type: 'path', ref: 'c.b', index: 1 });
  });

  it('skips an anim.set that changes nothing', async () => {
    const { app, editing } = edit([fade]);
    await app.commands.dispatch({ type: 'anim.set', ref: 'c.b', index: 0 });
    await app.commands.dispatch({ type: 'anim.set', ref: 'c.b', index: 0, start: 'beat' });
    expect(editing.apply).not.toHaveBeenCalled();
    await app.commands.dispatch({ type: 'anim.set', ref: 'c.b', index: 7 });
    expect(app.store.state.animations.status).toBe('no build step at index 7');
  });

  it('refuses to move or set steps beside an invalid one, but removes it', async () => {
    const { app, editing } = edit([fade, 42, pop]);
    await app.commands.dispatch({ type: 'anim.move', ref: 'c.b', from: 0, to: 2 });
    await app.commands.dispatch({ type: 'anim.set', ref: 'c.b', index: 0, dur: 1 });
    expect(editing.apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toBe('Remove the invalid step first.');
    await app.commands.dispatch({ type: 'anim.remove', ref: 'c.b', index: 1 });
    expect(applied(editing)).toEqual([batch('Remove Animation', [fade, pop])]);
  });

  it('clears its own refusal on the next edit but keeps a catalog error', async () => {
    const { app } = edit([fade]);
    await app.commands.dispatch({ type: 'anim.remove', ref: 'c.b', index: 5 });
    await app.commands.dispatch({ type: 'anim.set', ref: 'c.b', index: 0, dur: 1 });
    expect(app.store.state.animations.status).toBeNull();
    app.store.patch('animations', { status: 'sidecar gone' });
    await app.commands.dispatch({ type: 'anim.set', ref: 'c.b', index: 0, dur: 2 });
    expect(app.store.state.animations.status).toBe('sidecar gone');
  });

  it('removes, moves and sets steps with their own undo titles', async () => {
    const { app, editing } = edit([fade, pop]);
    await app.commands.dispatch({ type: 'anim.move', ref: 'c.b', from: 1, to: 0 });
    await app.commands.dispatch({ type: 'anim.set', ref: 'c.b', index: 1, start: 'with', dur: 2 });
    await app.commands.dispatch({ type: 'anim.remove', ref: 'c.b', index: 0 });
    expect(editing.selectOnReload).toHaveBeenLastCalledWith('box');
    const last = edit([fade]);
    await last.app.commands.dispatch({ type: 'anim.remove', ref: 'c.b', index: 0 });
    expect([...applied(editing), ...applied(last.editing)]).toEqual([
      batch('Reorder Animations', [pop, fade]),
      batch('Effect Options', [fade, { ...pop, start: 'with', dur: 2 }]),
      batch('Remove Animation', [pop]),
      batch('Remove Animation', null), // the last step goes: no builds key
    ]);
  });

  it('runs a second edit on the builds the first one wrote', async () => {
    const [a, b, c] = [fade, pop, { ...fade, sel: '#c' }];
    const builds: unknown[] = [a, b, c];
    const { app, editing } = edit(builds);
    let release: () => void = () => {};
    editing.apply.mockImplementationOnce(async (op: unknown) => {
      await new Promise<void>((r) => { release = r; });
      builds.splice(0, 3, ...(op as ReturnType<typeof batch>).args.ops[0]!.args.builds!);
      return { ok: true };
    });
    const first = app.commands.dispatch({ type: 'anim.move', ref: 'c.b', from: 2, to: 1 });
    const second = app.commands.dispatch({ type: 'anim.move', ref: 'c.b', from: 1, to: 0 });
    await settle();
    release();
    await Promise.all([first, second]);
    expect(applied(editing)).toEqual([batch('Reorder Animations', [a, c, b]), batch('Reorder Animations', [c, a, b])]);
  });

  it('refuses every edit while the film plays', async () => {
    const { app, editing } = edit([fade]);
    app.store.patch('playback', { playing: true });
    await app.commands.dispatch({ type: 'anim.add', ref: 'c.b', sel: '#box', effect: 'in' });
    await app.commands.dispatch({ type: 'anim.remove', ref: 'c.b', index: 0 });
    expect(editing.apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toBe('Pause the film to change animations.');
  });

  it('refuses an edit while an undo or another edit is queued', async () => {
    const { app, editing } = edit([fade]);
    app.store.patch('editing', { busy: true });
    await app.commands.dispatch({ type: 'anim.remove', ref: 'c.b', index: 0 });
    expect(editing.apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toBe('Wait for the last edit to finish.');
  });

  it('refuses an edit until an outside change to talk.json is read again', async () => {
    const { app, editing } = edit([fade]);
    editing.spineStale = true;
    await app.commands.dispatch({ type: 'anim.set', ref: 'c.b', index: 0, dur: 1 });
    expect(editing.apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toBe('The talk changed; wait for it to reload.');
  });

  it('refuses edits while editing is suspended (presenting)', async () => {
    const { app, editing } = edit([fade]);
    editing.suspended = true;
    await app.commands.dispatch({ type: 'anim.move', ref: 'c.b', from: 0, to: 0 });
    expect(editing.apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toBe('Animations cannot be changed right now.');
  });

  it('puts a missing beat or a bad index in status', async () => {
    const { app, editing } = edit([fade]);
    await app.commands.dispatch({ type: 'anim.remove', ref: 'x.y', index: 0 });
    expect(app.store.state.animations.status).toBe('There is no beat x.y.');
    await app.commands.dispatch({ type: 'anim.remove', ref: 'c.b', index: 3 });
    expect(app.store.state.animations.status).toBe('no build step at index 3');
    expect(editing.apply).not.toHaveBeenCalled();
  });

  it('validates the edit commands', () => {
    const ok = (c: unknown) => commandSchema.safeParse(c).success;
    expect(ok({ type: 'anim.add', ref: 'c.b', sel: '#box', effect: 'in' })).toBe(true);
    expect(ok({ type: 'anim.add', ref: 'c.b', sel: '#box' })).toBe(false);
    expect(ok({ type: 'anim.add', ref: 'c.b', sel: '#box', effect: 'in', preset: 'pop' })).toBe(false);
    expect(ok({ type: 'anim.add', ref: 'c.b', sel: '#box', effect: 'in', params: { from: 'left' } })).toBe(false);
    expect(ok({ type: 'anim.add', ref: 'c.b', sel: '#box', preset: 'fly-in', params: { from: null } })).toBe(false);
    expect(ok({ type: 'anim.move', ref: 'c.b', from: -1, to: 0 })).toBe(false);
    expect(ok({ type: 'anim.set', ref: 'c.b', index: 0, dur: null, params: { from: 'left', n: null } })).toBe(true);
    expect(ok({ type: 'anim.set', ref: 'c.b', index: 0, start: 'soon' })).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`p${i}`, i]));
    expect(ok({ type: 'anim.set', ref: 'c.b', index: 0, params: many })).toBe(false);
    expect(ok({ type: 'anim.set', ref: 'c.b', index: 0, params: { from: [[1]] } })).toBe(false);
    expect(ok({ type: 'anim.set', ref: 'c.b', index: 0, params: { from: 'x'.repeat(513) } })).toBe(false);
  });
});

describe('editing controller reselection', () => {
  function controller(canEdit: boolean) {
    const store = new Store(initialState);
    store.patch('editing', { canEdit, selection: { id: 'title' } as never });
    const ctl = new EditingController({
      store, sidecar: { current: null } as never, canvas: { overlay: undefined } as never,
      script: () => 'canvas.js', nativeUndo: () => {},
    });
    ctl.selectOnReload('box');
    return { store, ctl, enable: vi.fn(async (_src: string, id: string | null) => ({ id })) };
  }

  it('selects the element an edit asked for when the reloaded canvas boots', async () => {
    const { store, ctl, enable } = controller(true);
    ctl.booted({ enable } as never);
    await settle();
    expect(enable).toHaveBeenCalledWith('canvas.js', 'box');
    expect(store.state.editing.selection).toEqual({ id: 'box' });
    ctl.booted({ enable } as never);
    await settle();
    expect(enable).toHaveBeenLastCalledWith('canvas.js', 'box');
  });

  it('drops the pending selection when a reload does not enable the overlay', async () => {
    const { store, ctl, enable } = controller(false);
    ctl.booted({ enable } as never);
    await settle();
    expect(enable).not.toHaveBeenCalled();
    store.patch('editing', { canEdit: true });
    ctl.booted({ enable } as never);
    await settle();
    expect(enable).toHaveBeenCalledWith('canvas.js', 'title');
  });

  it('marks the spine stale when talk.json changes outside the app', () => {
    const { ctl } = controller(true);
    ctl.changedExternally({ source: 'claude', paths: ['slides/a.html'] } as never);
    expect(ctl.spineStale).toBe(false);
    ctl.changedExternally({ source: 'claude', paths: ['talk.json'] } as never);
    expect(ctl.spineStale).toBe(true);
  });

  it('reloads the canvas when a dragged path is refused, not when it is taken', async () => {
    const reload = vi.fn();
    const canvas = { overlay: undefined, reload } as never;
    const store = new Store(initialState);
    const ctl = new EditingController({ store, sidecar: { current: null } as never, canvas, script: () => '', nativeUndo: () => {} });
    ctl.canvasMessage({ type: 'refused', id: 'box', reason: 'path-limits' }); // the page would not post it
    expect(store.state.status).toContain('motion path is too large');
    const taken = [true, false];
    ctl.onPath(async () => taken.shift()!);
    const path = { type: 'path', id: 'box', ref: 'c.b', index: 0, points: [[0, 0], [10, 0]] };
    ctl.canvasMessage(path);
    ctl.canvasMessage(path);
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
