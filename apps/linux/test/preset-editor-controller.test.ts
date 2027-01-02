import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialState } from '../src/shared/state.ts';
import type { App } from '../src/main/app.ts';
import { Store } from '../src/main/state/store.ts';
import { CommandRegistry } from '../src/main/commands.ts';
import { installAnimations } from '../src/main/animations/install.ts';
import { VALIDATE_DEBOUNCE_MS } from '../src/main/animations/editor-controller.ts';
import { PREVIEW_DEBOUNCE_MS } from '../src/main/animations/animations-controller.ts';

vi.mock('electron', () => ({}));

const fixture = (name: string) =>
  JSON.parse(readFileSync(resolve(__dirname, '../../../tests/rpc/presets', name), 'utf8')).result;
const got = fixture('presets.get.response.json');
const flyIn = got.doc;
const lowered = { fn: 'anim', at: 0, dur: 0.6, kf: [{ opacity: 0 }, { opacity: 1 }], kind: 'entrance', rel: [] };

function fakeApp(reply: (method: string, params?: unknown) => unknown) {
  const calls: { method: string; params?: unknown }[] = [];
  const client = {
    call: async (method: string, schema: { parse(v: unknown): unknown }, params?: unknown) => {
      calls.push({ method, params });
      return schema.parse(await reply(method, params));
    },
  };
  const store = new Store(initialState);
  const app = {
    store, commands: new CommandRegistry(), window: null,
    editing: {
      editable: true, spineStale: false,
      apply: vi.fn(async (_op: unknown) => ({ ok: true })), expectPreview: vi.fn(),
    },
    talk: { addHooks: () => {} },
    sidecar: { current: { client } },
    canvas: { overlay: { preview: vi.fn(async () => true), stopPreview: vi.fn(async () => true) } },
  } as unknown as App;
  installAnimations(app);
  const editor = () => app.store.state.animations.editor;
  return { app, calls, editor, of: (m: string) => calls.filter((c) => c.method === m) };
}

const defaultReply = (method: string) => {
  if (method === 'presets.get') return got;
  if (method === 'presets.expand') return { calls: [lowered], problems: [] };
  if (method === 'presets.save') return { id: 'fly-in', scope: 'library', doc: flyIn, path: '/lib/fly-in.sagepreset' };
  return { presets: [], problems: [], notes: [] };
};

const farther = { ...flyIn, params: { ...flyIn.params, distance: { type: 'number', default: 400 } } };

describe('preset editor controller', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  async function opened(reply = defaultReply) {
    const f = fakeApp(reply);
    await f.app.commands.dispatch({ type: 'preset.editor.open', id: 'fly-in', scope: 'builtin' });
    return f;
  }

  it('opens a draft of the preset and validates it once the debounce passes', async () => {
    const f = await opened();
    expect(f.of('presets.get')[0]?.params).toEqual({ id: 'fly-in', scope: 'builtin' });
    expect(f.editor()).toMatchObject({ doc: flyIn, problems: [], status: null });
    expect(f.of('presets.expand')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS);
    expect(f.of('presets.expand').map((c) => c.params)).toEqual([{ doc: flyIn }]);
  });

  it('debounces validation: a burst of updates expands only the last draft', async () => {
    const f = await opened();
    for (const dur of [0.7, 0.8, 0.9]) {
      await f.app.commands.dispatch({ type: 'preset.editor.update', doc: { ...flyIn, dur } });
      await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS / 2);
    }
    expect(f.of('presets.expand')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS);
    expect(f.of('presets.expand').map((c) => c.params)).toEqual([{ doc: { ...flyIn, dur: 0.9 } }]);
    expect(f.editor()?.doc.dur).toBe(0.9);
  });

  it('puts the problems presets.expand reports in state, and clears them once fixed', async () => {
    let problems = ['calls.0.dur: unknown identifier "missing"'];
    const f = await opened((m) => (m === 'presets.expand' ? { calls: null, problems } : defaultReply(m)));
    await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS);
    expect(f.editor()?.problems).toEqual(problems);
    problems = [];
    await f.app.commands.dispatch({ type: 'preset.editor.validate' });
    await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS);
    expect(f.editor()?.problems).toEqual([]);
  });

  it('previews the draft through the anim.preview path', async () => {
    const f = await opened();
    await f.app.commands.dispatch({ type: 'preset.editor.update', doc: farther });
    await f.app.commands.dispatch({ type: 'preset.editor.preview', target: 'box' });
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS);
    expect(f.of('presets.expand')[0]?.params).toEqual({ doc: farther });
    expect(f.app.canvas.overlay?.preview).toHaveBeenCalledWith('box', [lowered], false);
  });

  it('saves to this talk as one setPreset edit made by the app', async () => {
    const f = await opened();
    await f.app.commands.dispatch({ type: 'preset.editor.update', doc: farther });
    await f.app.commands.dispatch({ type: 'preset.editor.saveToTalk' });
    expect(f.app.editing.apply).toHaveBeenCalledTimes(1);
    expect(f.app.editing.apply).toHaveBeenCalledWith({ op: 'setPreset', args: { id: 'fly-in', preset: { ...farther, made: 'app' } } });
    expect(f.editor()?.status).toBe('Saved Fly In to this talk.');
  });

  it('saves to the library through presets.save, and shows a refusal inline', async () => {
    const f = await opened();
    await f.app.commands.dispatch({ type: 'preset.editor.saveToLibrary' });
    expect(f.of('presets.save').map((c) => c.params)).toEqual([{ doc: flyIn, replace: false }]);
    expect(f.editor()?.status).toBe('Saved Fly In to My library.');
    const refused = await opened((m) => {
      if (m === 'presets.save') throw new Error('fly-in is already in the library');
      return defaultReply(m);
    });
    await refused.app.commands.dispatch({ type: 'preset.editor.saveToLibrary', replace: true });
    expect(refused.of('presets.save')[0]?.params).toEqual({ doc: flyIn, replace: true });
    expect(refused.editor()?.status).toContain('fly-in is already in the library');
  });

  it('closes the draft, dropping a validation still waiting', async () => {
    const f = await opened();
    await f.app.commands.dispatch({ type: 'preset.editor.close' });
    await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS);
    expect(f.editor()).toBeNull();
    expect(f.of('presets.expand')).toHaveLength(0);
  });
});
