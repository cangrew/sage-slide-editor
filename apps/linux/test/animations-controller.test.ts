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

function fakeEditing(store: Store<typeof initialState>, builds: unknown[] | undefined) {
  return {
    suspended: false,
    spineStale: false,
    get editable() { return !store.state.playback.playing && !this.suspended; },
    currentSpine: { locate: (ref: string) => (ref === 'c.b' && builds ? { beat: { builds } } : undefined) },
    apply: vi.fn(async (_op: unknown) => ({ ok: true })),
    selectOnReload: vi.fn((_id: string | undefined) => {}),
  };
}

function fakeApp(reply: () => Promise<unknown>, builds?: unknown[]) {
  const hooks: TalkHooks[] = [];
  const calls: string[] = [];
  const client = {
    call: async (method: string, schema: { parse(v: unknown): unknown }) => { calls.push(method); return schema.parse(await reply()); },
  };
  const store = new Store(initialState);
  const keys: KeyWatcher[] = [];
  const app = {
    store, commands: new CommandRegistry(), window: null, editing: fakeEditing(store, builds),
    watchKeys: (w: KeyWatcher) => keys.push(w),
    talk: { addHooks: (h: TalkHooks) => hooks.push(h) },
    sidecar: { current: { client } },
  } as unknown as App;
  installAnimations(app);
  const emit = (fn: (h: TalkHooks) => void) => hooks.forEach(fn);
  /** A key reaching main's before-input-event (as from the canvas webview); true if swallowed. */
  const press = (key: string) => keys.some((w) => w({ type: 'keyDown', key }));
  return { app, calls, emit, press, editing: app.editing as unknown as ReturnType<typeof fakeEditing> };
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
