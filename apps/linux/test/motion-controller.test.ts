// The motion slice: talk.cues rows fetched on open and rebuild, cleared on close, stale replies
// dropped. A fake sidecar stands in for the real one; the talk controller drives the hooks.
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { memoryStore } from '@sage/app-core/platform';
import type { CuesResult } from '@sage/app-core/cues-protocol';
import type { SupervisorEvent } from '@sage/app-core/sidecar-supervisor';
import type { SidecarClient } from '@sage/app-core/sidecar-client';
import { initialState, type AppState } from '../src/shared/state.ts';
import { initialMotion } from '../src/shared/state/motion.ts';
import { Store } from '../src/main/state/store.ts';
import type { SidecarHost } from '../src/main/sidecar/sidecar-host.ts';
import { TalkController } from '../src/main/talk/talk-controller.ts';
import { MotionController } from '../src/main/motion/install.ts';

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
  const built = () => notify('talk.built', { trigger: 'change', ok: true, diagnostics: [], ms: 5 });
  return { store, calls, pending, talk, notify, built, motion: () => store.state.motion };
}

describe('MotionController', () => {
  it('fetches on opened and rebuilt', async () => {
    const t = setup();
    await t.talk.open(TALK);
    expect(t.calls).toEqual(['talk.cues']);
    t.pending[0]!.resolve(reply('fadeIn'));
    await settle();
    expect(t.motion().cues.map((c) => c.method)).toEqual(['fadeIn']);
    expect(t.motion().files).toEqual({ 'beats/intro.js': DIGEST });
    expect(t.motion().error).toBeNull();

    t.built();
    expect(t.calls).toHaveLength(2);
    t.pending[1]!.resolve(reply('slideIn'));
    await settle();
    expect(t.motion().cues.map((c) => c.method)).toEqual(['slideIn']);
  });

  it('refetches after a rebuild caused by a Claude-authored talk.changed', async () => {
    const t = setup();
    await t.talk.open(TALK);
    t.pending[0]!.resolve(reply('fadeIn'));
    await settle();
    t.notify('talk.changed', { paths: ['beats/intro.js'], source: 'claude' });
    t.built();
    expect(t.calls).toHaveLength(2);
    t.pending[1]!.resolve(reply('drawLine'));
    await settle();
    expect(t.motion().cues.map((c) => c.method)).toEqual(['drawLine']);
  });

  it('clears on closed', async () => {
    const t = setup();
    await t.talk.open(TALK);
    t.pending[0]!.resolve(reply('fadeIn'));
    await settle();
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
    const t = setup();
    await t.talk.open(TALK);
    t.pending[0]!.resolve(reply('fadeIn'));
    await settle();
    t.built();
    t.pending[1]!.reject(new Error('talk.cues failed'));
    await settle();
    expect(t.motion()).toMatchObject({ cues: [], files: {}, error: 'talk.cues failed' });
  });

  it('does not fetch while the talk cannot be edited', async () => {
    const store = new Store<AppState>(initialState);
    const calls: string[] = [];
    const call = async (m: string) => { calls.push(m); return reply('x'); };
    await new MotionController({ store, client: () => ({ call }) as unknown as Pick<SidecarClient, 'call'> }).refresh();
    expect(calls).toEqual([]);
    expect(store.state.motion.cues).toEqual([]);
  });
});
