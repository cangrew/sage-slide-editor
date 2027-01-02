import { describe, expect, it, vi } from 'vitest';
import { initialState } from '../src/shared/state.ts';
import type { App } from '../src/main/app.ts';
import type { TalkHooks } from '../src/main/talk/talk-controller.ts';
import { Store } from '../src/main/state/store.ts';
import { CommandRegistry } from '../src/main/commands.ts';
import { installAnimations } from '../src/main/animations/install.ts';
import { commandSchema } from '../src/shared/commands.ts';
import { EditingController } from '../src/main/canvas/editing-controller.ts';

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
    expectPreview: vi.fn((_p: unknown) => {}),
  };
}

function fakeBridge() {
  return {
    preview: vi.fn(async (_key: string, _calls: unknown[], _loop: boolean) => true),
    stopPreview: vi.fn(async () => true),
  };
}

function fakeApp(reply: (method: string, params?: unknown) => Promise<unknown>, builds?: unknown[]) {
  const hooks: TalkHooks[] = [];
  const calls: string[] = [];
  const client = {
    call: async (method: string, schema: { parse(v: unknown): unknown }, params?: unknown) => {
      calls.push(method);
      return schema.parse(await reply(method, params));
    },
  };
  const store = new Store(initialState);
  const app = {
    store, commands: new CommandRegistry(), window: null, editing: fakeEditing(store, builds),
    talk: { addHooks: (h: TalkHooks) => hooks.push(h) },
    sidecar: { current: { client } },
    canvas: { overlay: fakeBridge() },
  } as unknown as App;
  installAnimations(app);
  const emit = (fn: (h: TalkHooks) => void) => hooks.forEach(fn);
  const bridge = (app.canvas as unknown as { overlay: ReturnType<typeof fakeBridge> }).overlay;
  return { app, calls, emit, bridge, editing: app.editing as unknown as ReturnType<typeof fakeEditing> };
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

describe('animation preview', () => {
  const lowered = { fn: 'anim', at: 0, dur: 0.5, kf: [{ opacity: 0 }, { opacity: 1 }], kind: 'entrance', rel: ['opacity'] };
  const expanded = async (method: string) => (method === 'presets.expand' ? { calls: [lowered], problems: [] } : listed);
  const preview = { type: 'anim.preview', target: 'box', preset: 'fade-in', scope: 'builtin' } as const;

  it('debounces hovers, then expands the last preset and plays it on the canvas', async () => {
    vi.useFakeTimers();
    try {
      const params: unknown[] = [];
      const { app, bridge } = fakeApp(async (method, p) => { params.push(p); return expanded(method); });
      await app.commands.dispatch({ ...preview, preset: 'pop', scope: 'talk' });
      await vi.advanceTimersByTimeAsync(100);
      await app.commands.dispatch({ ...preview, params: { from: 'left' }, dur: 1 });
      await vi.advanceTimersByTimeAsync(149);
      expect(bridge.preview).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(params).toEqual([{ id: 'fade-in', scope: 'builtin', params: { from: 'left' }, dur: 1 }]);
      expect(bridge.preview).toHaveBeenCalledWith('box', [lowered], false);
      expect(app.store.state.animations.previewing).toEqual({ target: 'box', presetId: 'fade-in' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('puts a failed expansion in status and plays nothing', async () => {
    vi.useFakeTimers();
    try {
      const failed = { calls: null, problems: ['calls.0.dur: unknown identifier "missing"'] };
      const { app, bridge } = fakeApp(async (method) => (method === 'presets.expand' ? failed : listed));
      await app.commands.dispatch(preview);
      await vi.advanceTimersByTimeAsync(150);
      expect(bridge.preview).not.toHaveBeenCalled();
      expect(app.store.state.animations.status).toBe('fade-in cannot be previewed: calls.0.dur: unknown identifier "missing"');
      expect(app.store.state.animations.previewing).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops an expand superseded while in flight: no play, no status', async () => {
    vi.useFakeTimers();
    try {
      let answer: (v: unknown) => void = () => {};
      const slow = new Promise((r) => { answer = r; });
      const { app, bridge } = fakeApp(async (method) => (method === 'presets.expand' ? slow : listed));
      await app.commands.dispatch({ ...preview, preset: 'pop', scope: 'talk' });
      await vi.advanceTimersByTimeAsync(150);
      await app.commands.dispatch({ type: 'anim.previewStop' });
      answer({ calls: null, problems: ['late'] });
      await vi.advanceTimersByTimeAsync(0);
      expect(bridge.preview).not.toHaveBeenCalled();
      expect(app.store.state.animations.status).toBeNull();
      expect(app.store.state.animations.previewing).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends the running preview when the next one cannot expand, and reports a failed call', async () => {
    vi.useFakeTimers();
    try {
      const { app, bridge } = fakeApp(async (method, p) => {
        if (method !== 'presets.expand') return listed;
        if ((p as { id: string }).id === 'broken') throw new Error('sidecar gone');
        return { calls: [lowered], problems: [] };
      });
      await app.commands.dispatch({ ...preview, loop: true });
      await vi.advanceTimersByTimeAsync(150);
      expect(app.store.state.animations.previewing).toEqual({ target: 'box', presetId: 'fade-in' });
      await app.commands.dispatch({ ...preview, preset: 'broken' });
      await vi.advanceTimersByTimeAsync(150);
      expect(bridge.preview).toHaveBeenCalledTimes(1);
      expect(bridge.stopPreview).toHaveBeenCalled();
      expect(app.store.state.animations.previewing).toBeNull();
      expect(app.store.state.animations.status).toMatch(/^broken cannot be previewed: .*sidecar gone/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops: a pending hover never plays and the canvas preview ends', async () => {
    vi.useFakeTimers();
    try {
      const { app, bridge, calls } = fakeApp(expanded);
      await app.commands.dispatch(preview);
      await app.commands.dispatch({ type: 'anim.previewStop' });
      await vi.advanceTimersByTimeAsync(200);
      expect(calls).toEqual([]);
      expect(bridge.preview).not.toHaveBeenCalled();
      expect(bridge.stopPreview).toHaveBeenCalled();
      expect(app.store.state.animations.previewing).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('follows the canvas messages for previewing, whichever channel lands first', () => {
    const store = new Store(initialState);
    const ctl = new EditingController({
      store, sidecar: { current: null } as never, canvas: { overlay: undefined } as never,
      script: () => 'canvas.js', nativeUndo: () => {},
    });
    const pop = { target: 'box', presetId: 'pop' };
    ctl.expectPreview(pop);
    store.patch('animations', { previewing: pop }); // the bridge.preview reply lands first
    ctl.canvasMessage({ kind: 'canvas', type: 'preview', state: 'bogus' });
    expect(store.state.animations.previewing).toEqual(pop);
    ctl.canvasMessage({ kind: 'canvas', type: 'preview', state: 'stopped' }); // the replaced preview's stop
    ctl.canvasMessage({ kind: 'canvas', type: 'preview', state: 'playing' });
    expect(store.state.animations.previewing).toEqual(pop);
    ctl.canvasMessage({ kind: 'canvas', type: 'preview', state: 'stopped' });
    expect(store.state.animations.previewing).toBeNull();
    store.patch('animations', { previewing: pop });
    ctl.booted({ enable: vi.fn(async () => null) } as never);
    expect(store.state.animations.previewing).toBeNull();
  });

  it('ends the running preview when there is no sidecar, and reports a preset the canvas cannot play', async () => {
    vi.useFakeTimers();
    try {
      const { app, bridge, editing } = fakeApp(expanded);
      await app.commands.dispatch(preview);
      await vi.advanceTimersByTimeAsync(150);
      expect(editing.expectPreview).toHaveBeenCalledWith({ target: 'box', presetId: 'fade-in' });
      bridge.preview.mockResolvedValueOnce(false);
      await app.commands.dispatch({ ...preview, preset: 'pop' });
      await vi.advanceTimersByTimeAsync(150);
      expect(app.store.state.animations.status).toBe('pop cannot be previewed on this element');
      expect(app.store.state.animations.previewing).toBeNull();
      app.store.patch('animations', { previewing: { target: 'box', presetId: 'fade-in' } });
      (app.sidecar as { current: unknown }).current = null;
      await app.commands.dispatch(preview);
      await vi.advanceTimersByTimeAsync(150);
      expect(bridge.stopPreview).toHaveBeenCalledTimes(1);
      expect(app.store.state.animations.previewing).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('validates the preview commands', () => {
    const ok = (c: unknown) => commandSchema.safeParse(c).success;
    expect(ok(preview)).toBe(true);
    expect(ok({ type: 'anim.previewStop' })).toBe(true);
    expect(ok({ ...preview, scope: 'web' })).toBe(false);
    expect(ok({ ...preview, target: '' })).toBe(false);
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
});

describe('anim.playBeat and anim.playFrom', () => {
  const holds = [
    { index: 1, at: 4, label: 'One', backup: false, chapter: 'a', beat: 'a.one' },
    { index: 2, at: 9, label: 'Two', backup: false, chapter: 'a', beat: 'a.two' },
    { index: 3, at: 15, label: 'Three', backup: false, chapter: 'b', beat: 'b.three' },
  ];
  function playApp() {
    const { app } = fakeApp(async () => listed);
    const playRange = vi.fn((_from: number, _stopAt: number) => {});
    Object.assign(app.canvas, { suspended: false, filmHost: { playRange, waitUntilReady: async () => ({}) } });
    app.store.patch('document', { holds });
    return { app, playRange };
  }

  it('plays the first beat from 0 to its hold', async () => {
    const { app, playRange } = playApp();
    await app.commands.dispatch({ type: 'anim.playBeat', ref: 'a.one' });
    expect(playRange).toHaveBeenCalledWith(0, 4);
  });

  it('plays a middle beat from the previous hold to its own', async () => {
    const { app, playRange } = playApp();
    await app.commands.dispatch({ type: 'anim.playBeat', ref: 'a.two' });
    expect(playRange).toHaveBeenCalledWith(4, 9);
  });

  it('plays from 0.2 s before a row, clamped at 0, to the beat hold', async () => {
    const { app, playRange } = playApp();
    await app.commands.dispatch({ type: 'anim.playFrom', ref: 'a.two', start: 1.5 });
    const [from, stopAt] = playRange.mock.calls[0]!;
    expect(from).toBeCloseTo(5.3);
    expect(stopAt).toBe(9);
    await app.commands.dispatch({ type: 'anim.playFrom', ref: 'a.one', start: 0.1 });
    expect(playRange).toHaveBeenLastCalledWith(0, 4);
  });

  it('refuses a beat the film has no hold for, and plays nothing while presenting', async () => {
    const { app, playRange } = playApp();
    await app.commands.dispatch({ type: 'anim.playBeat', ref: 'c.gone' });
    expect(app.store.state.animations.status).toBe('There is no beat c.gone in the film.');
    Object.assign(app.canvas, { suspended: true });
    await app.commands.dispatch({ type: 'anim.playBeat', ref: 'a.one' });
    expect(playRange).not.toHaveBeenCalled();
  });
});

describe('anim.playBeat ordering and supersession', () => {
  const holdsOf = (at: number) => [
    { index: 1, at: 4, label: 'One', backup: false, chapter: 'a', beat: 'a.one' },
    { index: 2, at, label: 'B', backup: false, chapter: 'c', beat: 'c.b' },
  ];
  function setup(reply: (method: string) => Promise<unknown> = async () => listed) {
    const { app, editing, bridge } = fakeApp(reply, [{ sel: '#box', preset: 'fade-in' }, { sel: '#t', preset: 'pop' }]);
    const playRange = vi.fn((_from: number, _stopAt: number) => {});
    const waitUntilReady = vi.fn(async (): Promise<unknown> => ({}));
    Object.assign(app.canvas, { suspended: false, filmHost: { playRange, waitUntilReady } });
    app.store.patch('document', { holds: holdsOf(9) });
    return { app, editing, bridge, playRange, waitUntilReady };
  }

  it('plays after an edit dispatched before it, with the holds the edit wrote', async () => {
    const { app, editing, playRange } = setup();
    editing.apply.mockImplementationOnce(async () => {
      app.store.patch('document', { holds: holdsOf(11) });
      return { ok: true };
    });
    const move = app.commands.dispatch({ type: 'anim.move', ref: 'c.b', from: 0, to: 1 });
    const play = app.commands.dispatch({ type: 'anim.playBeat', ref: 'c.b' });
    await Promise.all([move, play]);
    expect(playRange).toHaveBeenCalledWith(4, 11);
    expect(editing.apply.mock.invocationCallOrder[0]).toBeLessThan(playRange.mock.invocationCallOrder[0]!);
  });

  it('waits for the reloaded film, and refuses when it never becomes ready', async () => {
    const { app, playRange, waitUntilReady } = setup();
    let ready: (v: unknown) => void = () => {};
    waitUntilReady.mockImplementationOnce(() => new Promise((r) => { ready = r; }));
    const play = app.commands.dispatch({ type: 'anim.playBeat', ref: 'c.b' });
    await settle();
    expect(playRange).not.toHaveBeenCalled();
    ready({});
    await play;
    expect(playRange).toHaveBeenCalledWith(4, 9);
    waitUntilReady.mockResolvedValueOnce(undefined);
    await app.commands.dispatch({ type: 'anim.playBeat', ref: 'c.b' });
    expect(playRange).toHaveBeenCalledTimes(1);
    expect(app.store.state.animations.status).toBe('The film is not ready to play.');
  });

  it('refuses play from a row that starts after the beat hold', async () => {
    const { app, playRange } = setup();
    await app.commands.dispatch({ type: 'anim.playFrom', ref: 'c.b', start: 5.5 });
    expect(playRange).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toBe('This row starts after the hold of c.b, so nothing plays.');
  });

  it('plays nothing when presenting starts while the film is still booting', async () => {
    const { app, playRange, waitUntilReady } = setup();
    let ready: (v: unknown) => void = () => {};
    waitUntilReady.mockImplementationOnce(() => new Promise((r) => { ready = r; }));
    const play = app.commands.dispatch({ type: 'anim.playBeat', ref: 'c.b' });
    await settle();
    Object.assign(app.canvas, { suspended: true });
    ready({});
    await play;
    expect(playRange).not.toHaveBeenCalled();
  });

  it('applies an edit dispatched after a play whose film never boots', async () => {
    const { app, editing, waitUntilReady } = setup();
    waitUntilReady.mockImplementationOnce(() => new Promise(() => {}));
    void app.commands.dispatch({ type: 'anim.playBeat', ref: 'c.b' });
    await app.commands.dispatch({ type: 'anim.move', ref: 'c.b', from: 0, to: 1 });
    expect(editing.apply).toHaveBeenCalledTimes(1);
  });

  it('refuses a beat whose hold equals the previous one with its own message', async () => {
    const { app, playRange } = setup();
    app.store.patch('document', { holds: holdsOf(4) });
    await app.commands.dispatch({ type: 'anim.playBeat', ref: 'c.b' });
    expect(playRange).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toBe('c.b has no time to play before its hold.');
  });

  it('supersedes a preview whose expand is still in flight', async () => {
    vi.useFakeTimers();
    try {
      let answer: (v: unknown) => void = () => {};
      const slow = new Promise((r) => { answer = r; });
      const { app, bridge, playRange } = setup(async (method) => (method === 'presets.expand' ? slow : listed));
      await app.commands.dispatch({ type: 'anim.preview', target: 'box', preset: 'fade-in', scope: 'builtin' });
      await vi.advanceTimersByTimeAsync(150);
      await app.commands.dispatch({ type: 'anim.playBeat', ref: 'c.b' });
      expect(playRange).toHaveBeenCalledWith(4, 9);
      answer({ calls: [{ fn: 'anim', at: 0, dur: 0.5, kf: [{ opacity: 0 }, { opacity: 1 }], kind: 'entrance', rel: ['opacity'] }], problems: [] });
      await vi.advanceTimersByTimeAsync(0);
      expect(bridge.preview).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
