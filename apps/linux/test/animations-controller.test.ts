import { describe, expect, it, vi } from 'vitest';
import { initialState } from '../src/shared/state.ts';
import type { App, KeyWatcher } from '../src/main/app.ts';
import type { TalkHooks } from '../src/main/talk/talk-controller.ts';
import { Store } from '../src/main/state/store.ts';
import { CommandRegistry } from '../src/main/commands.ts';
import { installAnimations } from '../src/main/animations/install.ts';
import { commandSchema } from '../src/shared/commands.ts';
import { EditingController } from '../src/main/canvas/editing-controller.ts';
import { SpineSnapshot } from '@sage/app-core/inspector';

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

/** Beat c.b holds builds; spine adds other beats and the talk's presets. */
interface FakeSpine { beats?: Record<string, unknown[]>; presets?: Record<string, unknown> }

function fakeEditing(store: Store<typeof initialState>, builds: unknown[] | undefined, spine: FakeSpine = {}) {
  const beats: Record<string, unknown[] | undefined> = { ...spine.beats, 'c.b': builds };
  return {
    suspended: false,
    spineStale: false,
    get editable() { return !store.state.playback.playing && !this.suspended; },
    currentSpine: {
      presets: spine.presets ?? {},
      locate: (ref: string) => (Object.hasOwn(beats, ref) && beats[ref] ? { beat: { builds: beats[ref] } } : undefined),
    },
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

function fakeApp(reply: (method: string, params?: unknown) => Promise<unknown>, builds?: unknown[], spine?: FakeSpine) {
  const hooks: TalkHooks[] = [];
  const calls: string[] = [];
  const client = {
    call: async (method: string, schema: { parse(v: unknown): unknown }, params?: unknown) => {
      calls.push(method);
      return schema.parse(await reply(method, params));
    },
  };
  const store = new Store(initialState);
  const keys: KeyWatcher[] = [];
  const app = {
    store, commands: new CommandRegistry(), window: null, editing: fakeEditing(store, builds, spine),
    watchKeys: (w: KeyWatcher) => keys.push(w),
    talk: { addHooks: (h: TalkHooks) => hooks.push(h) },
    sidecar: { current: { client } },
    canvas: { overlay: fakeBridge() },
  } as unknown as App;
  installAnimations(app);
  const emit = (fn: (h: TalkHooks) => void) => hooks.forEach(fn);
  const bridge = (app.canvas as unknown as { overlay: ReturnType<typeof fakeBridge> }).overlay;
  /** A key reaching main's before-input-event (as from the canvas webview); true if swallowed. */
  const press = (key: string) => keys.some((w) => w({ type: 'keyDown', key }));
  return { app, calls, emit, bridge, press, editing: app.editing as unknown as ReturnType<typeof fakeEditing> };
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
    expect(ok({ type: 'anim.add', ref: 'c.b', sel: '#box', effect: 'in', scope: 'library' })).toBe(false);
    expect(ok({ type: 'anim.moveToBeat', ref: 'c.b', index: 0, to: 'c.d', toIndex: 1 })).toBe(true);
  });
});

describe('animations controller library copy-in and moveToBeat', () => {
  const fade = { sel: '#box', preset: 'fade-in', start: 'beat', t: 0 };
  const swoosh = {
    format: 'sage-preset/1', id: 'swoosh', name: 'Swoosh', category: 'entrance', dur: 0.5, params: {},
    calls: [{ fn: 'anim', at: 0, dur: 0.5, kf: [{ opacity: 0 }, { opacity: 1 }] }],
  };
  const library = { id: 'swoosh', scope: 'library', name: 'Swoosh', category: 'entrance', dur: 0.5, path: '/lib/swoosh.sagepreset' };
  const reply = async (method: string) => method === 'presets.get'
    ? { id: 'swoosh', scope: 'library', doc: swoosh, path: '/lib/swoosh.sagepreset' }
    : { ...listed, presets: [...listed.presets, library] };
  const applied = (e: { apply: { mock: { calls: unknown[][] } } }) => e.apply.mock.calls.map((c) => c[0]);
  const add = { type: 'anim.add', ref: 'c.b', sel: '#box', preset: 'swoosh', scope: 'library' } as const;
  const addStepFor = (preset: string) => ({ op: 'setBuilds', args: { ref: 'c.b', builds: [fade, { sel: '#box', preset, start: 'after', t: 0 }] } });

  it('copies a library preset into talk.json before the step, in one batch', async () => {
    const { app, editing, calls } = fakeApp(reply, [fade]);
    await app.commands.dispatch(add);
    expect(calls).toEqual(['presets.get', 'presets.list']);
    expect(applied(editing)).toEqual([{ op: 'batch', args: { title: 'Add Animation', ops: [
      { op: 'setPreset', args: { id: 'swoosh', preset: swoosh } },
      addStepFor('swoosh'),
    ] } }]);
  });

  it('renames the copy to id-2 when the talk already has a different preset with that id', async () => {
    const { app, editing } = fakeApp(reply, [fade], { presets: { swoosh: { ...swoosh, name: 'Old' }, 'swoosh-2': swoosh } });
    const clash = fakeApp(reply, [fade], { presets: { swoosh: { ...swoosh, name: 'Old' } } });
    await clash.app.commands.dispatch(add);
    expect(applied(clash.editing)).toEqual([{ op: 'batch', args: { title: 'Add Animation', ops: [
      { op: 'setPreset', args: { id: 'swoosh-2', preset: { ...swoosh, id: 'swoosh-2' } } },
      addStepFor('swoosh-2'),
    ] } }]);
    // swoosh-2 is taken too, but by another preset: the copy goes to swoosh-3.
    (editing.currentSpine.presets as Record<string, unknown>)['swoosh-2'] = { ...swoosh, id: 'swoosh-2', name: 'Other' };
    await app.commands.dispatch(add);
    expect((applied(editing)[0] as { args: { ops: { args: { id?: string } }[] } }).args.ops[0]!.args.id).toBe('swoosh-3');
  });

  it('renames the copy when a built-in has its id', async () => {
    const { app, editing } = fakeApp(async (m) => m === 'presets.get'
      ? { id: 'fade-in', scope: 'library', doc: { ...swoosh, id: 'fade-in' } } : listed, [fade]);
    app.store.patch('animations', { catalog: [{ id: 'fade-in', name: 'Fade In', category: 'entrance', scope: 'builtin', description: null }] });
    await app.commands.dispatch({ ...add, preset: 'fade-in' });
    expect((applied(editing)[0] as { args: { ops: { args: { id?: string } }[] } }).args.ops[0]!.args.id).toBe('fade-in-2');
  });

  it('asks the sidecar for the built-ins, so an unloaded catalog does not let the copy shadow one', async () => {
    const { app, editing, calls } = fakeApp(async (m) => m === 'presets.get'
      ? { id: 'fade-in', scope: 'library', doc: { ...swoosh, id: 'fade-in' } } : listed, [fade]);
    expect(app.store.state.animations.catalog).toEqual([]);
    await app.commands.dispatch({ ...add, preset: 'fade-in' });
    expect(calls).toContain('presets.list');
    expect((applied(editing)[0] as { args: { ops: { args: { id?: string } }[] } }).args.ops[0]!.args.id).toBe('fade-in-2');
  });

  it('refuses a library add when the built-ins cannot be listed', async () => {
    const { app, editing } = fakeApp(async (m) => {
      if (m === 'presets.list') throw new Error('list failed');
      return reply(m);
    }, [fade]);
    await app.commands.dispatch(add);
    expect(editing.apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toContain('list failed');
  });

  it('reuses an identical copy the talk already holds', async () => {
    const { app, editing } = fakeApp(reply, [fade], { presets: { swoosh } });
    await app.commands.dispatch(add);
    expect(applied(editing)).toEqual([{ op: 'batch', args: { title: 'Add Animation', ops: [addStepFor('swoosh')] } }]);
  });

  it('puts a failed library read in status without editing', async () => {
    const { app, editing } = fakeApp(async () => { throw new Error('no such preset'); }, [fade]);
    await app.commands.dispatch(add);
    expect(editing.apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toContain('no such preset');
  });

  it('moves a step to another beat as one batch of two setBuilds', async () => {
    const pop = { sel: '#title', preset: 'pop', start: 'beat', t: 0 };
    const { app, editing } = fakeApp(reply, [fade], { beats: { 'c.d': [pop] } });
    await app.commands.dispatch({ type: 'anim.moveToBeat', ref: 'c.b', index: 0, to: 'c.d' });
    expect(applied(editing)).toEqual([{ op: 'batch', args: { title: 'Move Animation to Beat', ops: [
      { op: 'setBuilds', args: { ref: 'c.b', builds: null } },
      { op: 'setBuilds', args: { ref: 'c.d', builds: [pop, fade] } },
    ] } }]);
    expect(editing.selectOnReload).toHaveBeenCalledWith('box');
  });

  it('moves a step unchanged, keeping its start, and places it at toIndex', async () => {
    const pop = { sel: '#title', preset: 'pop', start: 'beat', t: 0 };
    const withStep = { sel: '#box', preset: 'fade-in', start: 'with', t: 1.5 };
    const { app, editing } = fakeApp(reply, [fade, withStep], { beats: { 'c.d': [pop] } });
    await app.commands.dispatch({ type: 'anim.moveToBeat', ref: 'c.b', index: 1, to: 'c.d' });
    await app.commands.dispatch({ type: 'anim.moveToBeat', ref: 'c.b', index: 1, to: 'c.d', toIndex: 0 });
    const targets = applied(editing).map((op) => (op as { args: { ops: { args: { builds: unknown } }[] } }).args.ops[1]!.args.builds);
    expect(targets[0]).toEqual([pop, withStep]);
    expect(targets[1]).toEqual([{ ...withStep, start: 'beat' }, pop]);
  });

  it('moves a step that is not an object verbatim', async () => {
    const pop = { sel: '#title', preset: 'pop', start: 'beat', t: 0 };
    const { app, editing } = fakeApp(reply, ['fade', null], { beats: { 'c.d': [pop] } });
    await app.commands.dispatch({ type: 'anim.moveToBeat', ref: 'c.b', index: 0, to: 'c.d' });
    await app.commands.dispatch({ type: 'anim.moveToBeat', ref: 'c.b', index: 1, to: 'c.d' });
    const ops = applied(editing).map((op) => (op as { args: { ops: unknown[] } }).args.ops);
    expect(ops[0]).toEqual([
      { op: 'setBuilds', args: { ref: 'c.b', builds: [null] } },
      { op: 'setBuilds', args: { ref: 'c.d', builds: [pop, 'fade'] } },
    ]);
    expect((ops[1]![1] as { args: { builds: unknown } }).args.builds).toEqual([pop, null]);
  });

  it('refuses a library add when the film starts playing during the preset read', async () => {
    let answer!: () => void;
    const held = new Promise<void>((r) => { answer = r; });
    const { app, editing } = fakeApp(async (m) => { if (m === 'presets.get') await held; return reply(m); }, [fade]);
    const pending = app.commands.dispatch(add);
    await settle();
    app.store.patch('playback', { playing: true });
    answer();
    await pending;
    expect(editing.apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toBe('Pause the film to change animations.');
  });

  it('reuses a talk copy that has the same content with its keys in another order', async () => {
    const reordered = { calls: [{ kf: [{ opacity: 0 }, { opacity: 1 }], dur: 0.5, at: 0, fn: 'anim' }], params: {}, dur: 0.5, category: 'entrance', name: 'Swoosh', id: 'swoosh', format: 'sage-preset/1' };
    const { app, editing } = fakeApp(reply, [fade], { presets: { swoosh: reordered } });
    await app.commands.dispatch(add);
    expect(applied(editing)).toEqual([{ op: 'batch', args: { title: 'Add Animation', ops: [addStepFor('swoosh')] } }]);
  });

  it('keeps a renamed copy within the 64 character id limit', async () => {
    const long = `${'a'.repeat(62)}-b`;
    const { app, editing } = fakeApp(async (m) => m === 'presets.get'
      ? { id: long, scope: 'library', doc: { ...swoosh, id: long } } : listed, [fade], { presets: { [long]: { ...swoosh, id: long, name: 'Old' } } });
    await app.commands.dispatch({ ...add, preset: long });
    const id = (applied(editing)[0] as { args: { ops: { args: { id?: string } }[] } }).args.ops[0]!.args.id!;
    expect(id).toBe(`${'a'.repeat(62)}-2`);
    expect(id.length).toBeLessThanOrEqual(64);
  });

  it('refuses a move to the same beat or a missing one', async () => {
    const { app, editing } = fakeApp(reply, [fade]);
    await app.commands.dispatch({ type: 'anim.moveToBeat', ref: 'c.b', index: 0, to: 'c.b' });
    expect(app.store.state.animations.status).toBe('The step is already on c.b.');
    await app.commands.dispatch({ type: 'anim.moveToBeat', ref: 'c.b', index: 0, to: 'x.y' });
    expect(app.store.state.animations.status).toBe('There is no beat x.y.');
    expect(editing.apply).not.toHaveBeenCalled();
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

describe('Animation Painter', () => {
  const builds = [{ sel: '#need1', effect: 'in', t: 0, dur: 1 }, { sel: '#other', effect: 'in', start: 'after', t: 0 }];
  const spine = new SpineSnapshot([{ id: 'c', label: 'C', beats: [{ id: 'b', label: 'B', builds }, { id: 'd', label: 'D' }] }]);
  const jsCue = (lock: string | null, over: Record<string, unknown> = {}) => ({
    beat: 'c.b', origin: 'js', method: 'in', sel: '#need1', key: { method: 'in', sel: '#need1', nth: 0, text: "B.in('#need1')" },
    file: 'beats/c.js', range: [0, 10], count: 1, calls: 1, start: 0, end: 1, targets: ['#need1'],
    lock, editable: ['t'], opts: {}, t: 0, dur: 1, opacity: true, ...over,
  });
  /** A literal `B.in('#need1', 0.5, { dur: 0.8, y: 14 })` in beat c.d, which has no builds. */
  const flyIn = jsCue(null, {
    beat: 'c.d', key: { method: 'in', sel: '#need1', nth: 0, text: "B.in('#need1', 0.5, { dur: 0.8, y: 14 })" },
    range: [20, 60], start: 0.5, end: 1.3, t: 0.5, dur: 0.8, opts: { dur: 0.8, y: 14 },
  });
  const item = (id: string) => ({ id }) as never;

  function painter(cues: unknown[] = [], current: SpineSnapshot = spine) {
    const f = fakeApp(async () => ({ cues, digests: { 'beats/c.js': 'a'.repeat(64) } }));
    (f.editing as { currentSpine: unknown }).currentSpine = current;
    const select = async (...ids: string[]) => {
      f.app.store.patch('editing', { canEdit: true, selection: ids.length ? item(ids[0]!) : null, multi: ids.length > 1 ? ids.map(item) : [] });
      await settle();
    };
    return { ...f, select };
  }
  const batchOf = (call: unknown[] | undefined) => (call?.[0] as { args: { title: string; ops: { args: { ref: string; builds: { sel: string }[] } }[] } }).args;

  it('paints every selected element in one titled batch, then disarms', async () => {
    const { app, editing, select } = painter();
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    expect(app.store.state.animations.painter).toEqual({ source: 'need1', sticky: false });
    await select('need2', 'need3');
    expect(editing.apply).toHaveBeenCalledTimes(1);
    const batch = batchOf(editing.apply.mock.calls[0]);
    expect(batch.title).toBe('Animation Painter');
    expect(batch.ops.map((o) => [o.args.ref, o.args.builds.map((b) => b.sel)])).toEqual([['c.b', ['#need1', '#need2', '#need3', '#other']]]);
    expect(app.store.state.animations.painter).toBeNull();
    await select('other');
    expect(editing.apply).toHaveBeenCalledTimes(1);
  });

  it('stays armed when sticky until Escape cancels it', async () => {
    const { app, editing, select } = painter();
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm', sticky: true });
    await select('need2');
    await select('need3');
    expect(editing.apply).toHaveBeenCalledTimes(2);
    expect(app.store.state.animations.painter).toEqual({ source: 'need1', sticky: true });
    await app.commands.dispatch({ type: 'anim.paintCancel' });
    await select('other');
    expect(editing.apply).toHaveBeenCalledTimes(2);
    expect(app.store.state.animations.painter).toBeNull();
  });

  it('Escape pressed on the canvas ends sticky mode before the overlay sees it', async () => {
    const { app, editing, press, select } = painter();
    expect(press('Escape')).toBe(false); // unarmed: the overlay keeps its Escape
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm', sticky: true });
    await select('need2');
    expect(press('Enter')).toBe(false);
    expect(press('Escape')).toBe(true);
    expect(app.store.state.animations.painter).toBeNull();
    await select('other');
    expect(editing.apply).toHaveBeenCalledTimes(1);
  });

  it('reports the JS rows it did not copy, with their lock reason', async () => {
    const words = jsCue(null, { method: 'words', key: { method: 'words', sel: '#need1', nth: 0, text: "B.words('#need1')" } });
    const { app, editing, select } = painter([jsCue('loop'), words]);
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    await select('need2');
    expect(editing.apply).toHaveBeenCalledTimes(1);
    const status = app.store.state.animations.status ?? '';
    expect(status).toMatch(/2 JS animations not copied/);
    expect(status).toMatch(/in on c\.b \(in a loop\)/);
    expect(status).toMatch(/words on c\.b \(JS source\)/);
  });

  it('copies a literal JS entrance to every target as a build step, in the one batch', async () => {
    const { app, editing, select } = painter([flyIn, jsCue('loop')]);
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    await select('need2', 'need3');
    // One apply is one undo step: it reverts every file the batch wrote.
    expect(editing.apply).toHaveBeenCalledTimes(1);
    const batch = batchOf(editing.apply.mock.calls[0]);
    expect(batch.title).toBe('Animation Painter');
    const step = { effect: 'in', t: 0.5, start: 'beat', dur: 0.8, y: 14 };
    expect(batch.ops).toEqual([
      { op: 'setBuilds', args: { ref: 'c.b', builds: [builds[0], { ...builds[0], sel: '#need2' }, { ...builds[0], sel: '#need3' }, builds[1]] } },
      { op: 'setBuilds', args: { ref: 'c.d', builds: [{ sel: '#need2', ...step }, { sel: '#need3', ...step }] } },
    ]);
    // The source keeps its cue: nothing edits the beat script.
    expect(JSON.stringify(batch.ops)).not.toMatch(/Cue/);
    const status = app.store.state.animations.status ?? '';
    expect(status).toBe('1 JS animation not copied: in on c.b (in a loop).');
  });

  it('skips a shared JS call that already reaches a target, as a shared selector', async () => {
    const shared = jsCue(null, {
      sel: '.card', key: { method: 'in', sel: '.card', nth: 0, text: "B.in('.card', 0.5, { stagger: 0.1 })" },
      targets: ['#need1', '#need2'], opts: { stagger: 0.1 },
    });
    const { app, editing, select } = painter([shared]);
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    await select('need2');
    const ops = batchOf(editing.apply.mock.calls[0]).ops;
    expect(ops.map((o) => o.args.ref)).toEqual(['c.b']);
    expect(app.store.state.animations.status).toBe('1 JS animation not copied: in on c.b (shared selector).');
  });

  it('adds a converted JS exit after the copied steps of the same beat', async () => {
    const exit = jsCue(null, { method: 'out', key: { method: 'out', sel: '#need1', nth: 0, text: "B.out('#need1', 2)" }, t: 2, opts: {} });
    const { app, editing, select } = painter([exit]);
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    await select('need2');
    const painted = batchOf(editing.apply.mock.calls[0]).ops[0]?.args.builds;
    expect(painted).toEqual([builds[0], { ...builds[0], sel: '#need2' }, builds[1], { sel: '#need2', effect: 'out', t: 2, start: 'beat' }]);
    expect(app.store.state.animations.status).toBeNull();
  });

  it('replaces the targets\' own steps in a beat the source animates only from JS', async () => {
    const old = [{ sel: '#need2', effect: 'in', t: 0, dur: 1 }, { sel: '#other', effect: 'in', start: 'with', t: 0 }];
    const withOld = new SpineSnapshot([{ id: 'c', label: 'C', beats: [{ id: 'b', label: 'B', builds }, { id: 'd', label: 'D', builds: old }] }]);
    const { app, editing, select } = painter([flyIn], withOld);
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    await select('need2');
    const d = batchOf(editing.apply.mock.calls[0]).ops.find((o) => o.args.ref === 'c.d')?.args.builds;
    expect(d).toEqual([{ sel: '#other', effect: 'in', start: 'beat', t: 0 }, { sel: '#need2', effect: 'in', t: 0.5, start: 'beat', dur: 0.8, y: 14 }]);
  });

  it('skips a target whose own JS in that beat would run before the painted step', async () => {
    const own = jsCue(null, {
      beat: 'c.d', method: 'out', sel: '#need2', key: { method: 'out', sel: '#need2', nth: 0, text: "B.out('#need2', 2)" },
      range: [70, 90], t: 2, targets: ['#need2'],
    });
    const { app, editing, select } = painter([flyIn, own]);
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    await select('need2', 'need3');
    const d = batchOf(editing.apply.mock.calls[0]).ops.find((o) => o.args.ref === 'c.d')?.args.builds;
    expect(d?.map((b) => b.sel)).toEqual(['#need3']);
    expect(app.store.state.animations.status).toBe(
      "1 JS animation not copied: in on c.d (for #need2, a later out on #need2 in this beat would run before the build (B.out('#need2', 2))).");
  });

  it('copies a JS exit to both targets and reports an entrance whose options a build cannot carry', async () => {
    const odd = { ...flyIn, opts: { dur: 0.8, ease: 'wobbly' } };
    const exit = jsCue(null, { beat: 'c.d', method: 'out', key: { method: 'out', sel: '#need1', nth: 1, text: "B.out('#need1', 3)" }, range: [62, 80], t: 3 });
    const { app, editing, select } = painter([odd, exit]);
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    await select('need2', 'need3');
    const d = batchOf(editing.apply.mock.calls[0]).ops.find((o) => o.args.ref === 'c.d')?.args.builds;
    expect(d).toEqual(['#need2', '#need3'].map((sel) => ({ sel, effect: 'out', t: 3, start: 'beat' })));
    expect(app.store.state.animations.status).toBe('1 JS animation not copied: in on c.d (options a build step cannot express).');
  });

  it('does nothing when the selection is only the source', async () => {
    const { app, editing, select } = painter();
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    await select();
    await select('need1');
    expect(editing.apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.painter).toEqual({ source: 'need1', sticky: false });
  });

  it('refuses a paint onto a beat with an invalid step, and stays armed', async () => {
    const { app, editing, select } = painter();
    (editing as { currentSpine: unknown }).currentSpine = new SpineSnapshot([{ id: 'c', label: 'C', beats: [{ id: 'b', label: 'B', builds: [builds[0], 'oops'] }] }]);
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    await select('need2');
    expect(editing.apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toBe('Remove the invalid step first.');
    expect(app.store.state.animations.painter).toEqual({ source: 'need1', sticky: false });
  });

  it('keeps a one-shot Painter armed when the paint is refused', async () => {
    const { app, editing, select } = painter();
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    app.store.patch('playback', { playing: true });
    await select('need2');
    expect(editing.apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.painter).toEqual({ source: 'need1', sticky: false });
    app.store.patch('playback', { playing: false });
    await select('need3');
    expect(editing.apply).toHaveBeenCalledTimes(1);
  });

  it('paints the named targets and reports the ones without a plain id', async () => {
    const { app, editing, select } = painter();
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    await select('need2', '3col');
    const batch = batchOf(editing.apply.mock.calls[0]);
    expect(batch.ops[0]?.args.builds.map((b) => b.sel)).toEqual(['#need1', '#need2', '#other']);
    expect(app.store.state.animations.status).toBe('Give "3col" a plain id to paint it.');
  });

  it('reports a failed apply on the status line instead of leaving it unhandled', async () => {
    const { app, editing, select } = painter();
    editing.apply.mockRejectedValueOnce(new Error('canvas gone'));
    await select('need1');
    await app.commands.dispatch({ type: 'anim.paintArm' });
    await select('need2');
    await settle();
    expect(app.store.state.animations.status).toMatch(/canvas gone/);
  });

  it('refuses to arm without a named element selected', async () => {
    const { app } = painter();
    await app.commands.dispatch({ type: 'anim.paintArm' });
    expect(app.store.state.animations.painter).toBeNull();
    expect(app.store.state.animations.status).toBeTruthy();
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
