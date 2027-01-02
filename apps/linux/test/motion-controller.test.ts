// The motion slice: talk.cues rows fetched on open and rebuild, cleared on close, stale replies
// dropped. A fake sidecar stands in for the real one; the talk controller drives the hooks.
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { memoryStore } from '@sage/app-core/platform';
import type { CuesResult } from '@sage/app-core/cues-protocol';
import type { SupervisorEvent } from '@sage/app-core/sidecar-supervisor';
import { initialState, type AppState } from '../src/shared/state.ts';
import { initialMotion } from '../src/shared/state/motion.ts';
import { Store } from '../src/main/state/store.ts';
import type { SidecarHost } from '../src/main/sidecar/sidecar-host.ts';
import { TalkController } from '../src/main/talk/talk-controller.ts';
import { MotionController, installMotion } from '../src/main/motion/install.ts';
import { CommandRegistry } from '../src/main/commands.ts';
import type { App } from '../src/main/app.ts';
import type { Cue } from '../src/shared/state/motion.ts';
import { ROWS_STALE, toBuildBlocker } from '../src/shared/commands/motion.ts';
import { moveBlocker } from '../src/renderer/src/animations/animations-view.ts';

const TALK = resolve(import.meta.dirname, '../../../fixtures/issta26');
const DIGEST = 'a'.repeat(64);
const settle = () => new Promise((r) => setTimeout(r, 0));

const reply = (method: string): CuesResult => ({
  cues: [{
    beat: 'intro.title', origin: 'js', method, sel: '#t', key: { method, sel: '#t', nth: 0, text: `${method}('#t')` },
    file: 'beats/intro.js', range: [0, 10], count: 1, calls: 1, start: 0, end: 1, targets: ['t'],
    lock: null, editable: [], opts: {}, t: 0, dur: 1, opacity: true,
  }],
  digests: { 'beats/intro.js': DIGEST },
});

interface Pending { resolve: (r: CuesResult) => void; reject: (e: Error) => void }

function setup() {
  const store = new Store<AppState>(initialState);
  const calls: string[] = [];
  const pending: Pending[] = [];
  let listener: (e: SupervisorEvent) => void = () => {};
  const client = {
    call: (method: string) => {
      calls.push(method);
      return new Promise((resolve, reject) => { pending.push({ resolve, reject }); });
    },
    close: async () => {},
  };
  const sup = { client, open: async (root: string) => ({ kind: 'beatFormat', root, filmURL: '', holds: [] }) };
  const sidecar = {
    current: sup, mode: 'development', running: true,
    ensure: async () => sup,
    subscribe: (l: (e: SupervisorEvent) => void) => { listener = l; return () => {}; },
  } as unknown as SidecarHost;
  // Stands in for the canvas, which sets canEdit before the motion hook runs.
  const canvas = {
    opened: () => store.patch('editing', { canEdit: true }),
    closed: () => store.patch('editing', { canEdit: false }),
  };
  const motion = new MotionController({ store, client: () => sidecar.current?.client });
  const talk = new TalkController({
    store, settings: memoryStore(), sidecar, locator: { environment: {}, home: '/tmp' }, hooks: [canvas, motion],
    desktop: { chooseTalk: async () => undefined, chooseNewTalk: async () => undefined, confirm: async () => true, reveal: () => {} },
  });
  const notify = (method: string, params: unknown) => listener({ type: 'notification', method, params } as SupervisorEvent);
  const built = (ok = true) => notify('talk.built', { trigger: 'change', ok, diagnostics: [], ms: 5 });
  return { store, calls, pending, talk, notify, built, controller: motion, motion: () => store.state.motion };
}

/** Opens the talk and lands the open's own fetch with one row of `method`. */
async function openWith(method: string) {
  const t = setup();
  await t.talk.open(TALK);
  t.pending[0]!.resolve(reply(method));
  await settle();
  return t;
}

describe('MotionController', () => {
  it('fetches on opened and rebuilt', async () => {
    const t = await openWith('fadeIn');
    expect(t.calls).toEqual(['talk.cues']);
    expect(t.motion()).toMatchObject({ files: { 'beats/intro.js': DIGEST }, error: null });
    t.built();
    t.pending[1]!.resolve(reply('slideIn'));
    await settle();
    expect(t.motion().cues.map((c) => c.method)).toEqual(['slideIn']);
  });

  it('refetches after a Claude-authored talk.changed whose rebuild fails', async () => {
    const t = await openWith('fadeIn');
    t.notify('talk.changed', { paths: ['beats/intro.js'], source: 'claude' });
    expect(t.calls).toHaveLength(1);
    t.built(false);
    expect(t.calls).toHaveLength(2);
    t.pending[1]!.resolve(reply('drawLine'));
    await settle();
    expect(t.motion().cues.map((c) => c.method)).toEqual(['drawLine']);
  });

  it('clears on closed', async () => {
    const t = await openWith('fadeIn');
    await t.talk.close();
    expect(t.motion()).toMatchObject({ cues: [], files: {}, error: null });
    expect(t.motion().generation).toBeGreaterThan(initialMotion.generation);
  });

  it('a stale generation is ignored', async () => {
    const t = setup();
    await t.talk.open(TALK);
    t.built();
    t.pending[1]!.resolve(reply('newer'));
    await settle();
    t.pending[0]!.resolve(reply('older'));
    await settle();
    expect(t.motion().cues.map((c) => c.method)).toEqual(['newer']);
    t.built();
    await t.talk.close();
    t.pending[2]!.resolve(reply('afterClose'));
    await settle();
    expect(t.motion().cues).toEqual([]);
  });

  it('a rejected call sets error and drops the last rows', async () => {
    const t = await openWith('fadeIn');
    t.built();
    t.pending[1]!.reject(new Error('talk.cues failed'));
    await settle();
    expect(t.motion()).toMatchObject({ cues: [], files: {}, error: 'talk.cues failed' });
  });

  it('does not fetch while the talk cannot be edited', async () => {
    const t = setup();
    await t.controller.refresh();
    expect(t.calls).toEqual([]);
    expect(t.motion().cues).toEqual([]);
  });
});

const eyeKey = { method: 'in', sel: '#c5-eye', nth: 0, text: "B.in('#c5-eye', 1.2, { y: 20 })" };
const EYE: Cue = {
  beat: 'tools.rr', origin: 'js', method: 'in', sel: '#c5-eye', key: eyeKey, file: 'beats/tools.js', range: [10, 41],
  count: 1, calls: 1, start: 1.2, end: 2.2, targets: ['c5-eye'], lock: null, editable: ['t', 'dur'], opts: { y: 20 }, t: 1.2, dur: null, opacity: true,
};
const LATER: Cue = {
  ...EYE, method: 'out', key: { method: 'out', sel: '#c5-eye', nth: 0, text: "B.out('#c5-eye', 3)" }, range: [60, 80], opts: {}, t: 3,
};
const STEP = { sel: '#c5-eye', effect: 'in', t: 1.2, start: 'beat', y: 20 };
const LATER_REASON = "a later out on #c5-eye in this beat would run before the build (B.out('#c5-eye', 3))";

/** An app with the motion feature installed over the given rows and tools.rr builds; talk.cues stays pending. */
function convertApp(cues: readonly Cue[], builds: unknown[] = [], apply = vi.fn(async (_op: unknown) => ({ ok: true }))) {
  const store = new Store<AppState>(initialState);
  store.set('motion', { ...initialMotion, cues });
  store.patch('editing', { canEdit: true });
  let editsListener: (s: { applied: number }) => void = () => {};
  const edits = { state: { applied: 0 }, subscribe: (l: typeof editsListener) => { editsListener = l; return () => {}; } };
  const spine = { builds };
  const editing = {
    editable: true, spineStale: false, apply, edits,
    currentSpine: { locate: (ref: string) => (ref === 'tools.rr' ? { beat: spine } : undefined) },
  };
  const pending: Pending[] = [];
  const client = { call: () => new Promise((resolve, reject) => { pending.push({ resolve, reject }); }) };
  const app = {
    store, commands: new CommandRegistry(), editing, talk: { addHooks: () => {} }, sidecar: { current: { client } },
  } as unknown as App;
  installMotion(app);
  /** An edit, undo or redo was applied: its spine is the new builds, as EditingController reloads it. */
  const applyEdit = (next: unknown[]) => { editsListener({ applied: ++edits.state.applied }); spine.builds = next; };
  return { app, apply, pending, applyEdit };
}

describe('motion conversion commands', () => {
  it('motion.toBuild applies the delete-and-append batch', async () => {
    const { app, apply } = convertApp([EYE]);
    await app.commands.dispatch({ type: 'motion.toBuild', ref: 'tools.rr', key: eyeKey });
    expect(apply).toHaveBeenCalledWith({ op: 'batch', args: { title: 'Move to Builds', ops: [
      { op: 'deleteCue', args: { ref: 'tools.rr', key: eyeKey } },
      { op: 'setBuilds', args: { ref: 'tools.rr', builds: [STEP] } },
    ] } });
  });

  it('motion.toScript applies the remove-and-insert batch', async () => {
    const { app, apply } = convertApp([], [STEP]);
    await app.commands.dispatch({ type: 'motion.toScript', ref: 'tools.rr', index: 0 });
    expect(apply).toHaveBeenCalledWith({ op: 'batch', args: { title: 'Move to Beat Script', ops: [
      { op: 'setBuilds', args: { ref: 'tools.rr', builds: null } },
      { op: 'insertCue', args: { ref: 'tools.rr', cue: { method: 'in', sel: '#c5-eye', t: 1.2, opts: { y: 20 } } } },
    ] } });
  });

  it('gives the blocker reason the CueRow item is disabled with, and refuses with it', async () => {
    expect(toBuildBlocker(EYE, [EYE], [])).toBeNull();
    expect(toBuildBlocker(EYE, [EYE, LATER], [])).toBe(LATER_REASON);
    expect(toBuildBlocker(EYE, [EYE], [{ effect: 'in' }])).toBe('Remove the invalid build step first.');
    const { app, apply } = convertApp([EYE, LATER]);
    await app.commands.dispatch({ type: 'motion.toBuild', ref: 'tools.rr', key: eyeKey });
    expect(apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toBe(LATER_REASON);
  });

  it('refuses a row that is no longer in the slice and a step that has no cue form', async () => {
    const { app, apply } = convertApp([], [{ sel: '#a', preset: 'rise', t: 1 }]);
    await app.commands.dispatch({ type: 'motion.toBuild', ref: 'tools.rr', key: eyeKey });
    expect(app.store.state.animations.status).toMatch(/changed/);
    await app.commands.dispatch({ type: 'motion.toScript', ref: 'tools.rr', index: 0 });
    expect(app.store.state.animations.status).toMatch(/cannot be written as a beat script cue/);
    expect(apply).not.toHaveBeenCalled();
  });

  it('refuses while an edit is queued and when the builds are not a list', async () => {
    const { app, apply } = convertApp([EYE]);
    app.store.patch('editing', { busy: true });
    await app.commands.dispatch({ type: 'motion.toBuild', ref: 'tools.rr', key: eyeKey });
    expect(app.store.state.animations.status).toBe('Wait for the last edit to finish.');
    app.store.patch('editing', { busy: false });
    Object.assign(app.editing, { currentSpine: { locate: () => ({ beat: { malformedBuilds: 'x' } }) } });
    await app.commands.dispatch({ type: 'motion.toBuild', ref: 'tools.rr', key: eyeKey });
    expect(app.store.state.animations.status).toBe('The builds of tools.rr are not a list; fix talk.json first.');
    expect(apply).not.toHaveBeenCalled();
  });

  it('refuses Move to Builds after an applied edit until the rows reload', async () => {
    // Arrange: Move into Beat Script appended B.in('#c5-eye') after the out; talk.cues has not answered.
    const { app, apply, pending, applyEdit } = convertApp([LATER], [STEP]);
    applyEdit([]);
    // Act
    await app.commands.dispatch({ type: 'motion.toBuild', ref: 'tools.rr', key: LATER.key! });
    // Assert
    expect(apply).not.toHaveBeenCalled();
    expect(app.store.state.animations.status).toBe(ROWS_STALE);
    const chapters = [{ id: 'tools', label: 'Tools', beats: [{ id: 'rr', label: 'RR', builds: [] }] }];
    expect(moveBlocker(LATER, app.store.state.motion, chapters as never)).toBe(ROWS_STALE);
    pending[0]!.resolve({ cues: [LATER, { ...EYE, range: [90, 120] }], digests: {} });
    await settle();
    expect(app.store.state.motion.stale).toBe(false);
    await app.commands.dispatch({ type: 'motion.toBuild', ref: 'tools.rr', key: LATER.key! });
    expect(app.store.state.animations.status).toMatch(/a later in on #c5-eye/);
    expect(apply).not.toHaveBeenCalled();
  });

  it('runs conversions one after another, each on the builds the previous one wrote', async () => {
    // Arrange: the first edit stays in flight (as while canvas text is being saved).
    const B: Cue = { ...EYE, sel: '#b', targets: ['b'], key: { method: 'in', sel: '#b', nth: 0, text: "B.in('#b', 2)" }, range: [50, 55], opts: {}, t: 2 };
    let finish: () => void = () => {};
    const apply = vi.fn((_op: unknown) => new Promise<{ ok: boolean }>((r) => { finish = () => { applyEdit([STEP]); r({ ok: true }); }; }));
    const { app, applyEdit } = convertApp([EYE, B], [], apply);
    // Act
    const first = app.commands.dispatch({ type: 'motion.toBuild', ref: 'tools.rr', key: eyeKey });
    const second = app.commands.dispatch({ type: 'motion.toBuild', ref: 'tools.rr', key: B.key! });
    await settle();
    // Assert
    expect(apply).toHaveBeenCalledOnce();
    finish();
    await first;
    await second;
    // The second read the first's builds and rows: those rows are stale until talk.cues answers.
    expect(apply).toHaveBeenCalledOnce();
    expect(app.store.state.animations.status).toBe(ROWS_STALE);
  });

  it('keeps a status line message it did not set when a conversion is accepted', async () => {
    const { app, apply } = convertApp([EYE]);
    app.store.patch('animations', { status: 'Remove the invalid step first.' });
    await app.commands.dispatch({ type: 'motion.toBuild', ref: 'tools.rr', key: eyeKey });
    expect(apply).toHaveBeenCalledOnce();
    expect(app.store.state.animations.status).toBe('Remove the invalid step first.');
  });
});
