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
import { SidecarError } from '@sage/app-core/sidecar-client';
import { commandSchema } from '../src/shared/commands.ts';

vi.mock('electron', () => ({}));

const fixture = (name: string) =>
  JSON.parse(readFileSync(resolve(__dirname, '../../../tests/rpc/presets', name), 'utf8')).result;
const got = fixture('presets.get.response.json');
const flyIn = got.doc;
/** Duplicate & Edit opens a copy under a fresh id, so no save writes over Fly In itself. */
const copy = { ...flyIn, id: 'fly-in-copy', name: 'Fly In copy' };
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
    store, commands: new CommandRegistry(), window: null, watchKeys: () => undefined,
    editing: {
      editable: true, spineStale: false,
      apply: vi.fn(async (_op: unknown) => ({ ok: true })), expectPreview: vi.fn(),
      onPath: () => undefined, onOverlayEnabled: () => undefined,
    },
    talk: { addHooks: () => {} },
    sidecar: { current: { client } },
    canvas: { overlay: { preview: vi.fn(async () => true), stopPreview: vi.fn(async () => true) } },
  } as unknown as App;
  installAnimations(app);
  const editor = () => app.store.state.animations.editor;
  return { app, calls, editor, of: (m: string) => calls.filter((c) => c.method === m) };
}

const defaultReply = (method: string, params?: unknown) => {
  if (method === 'presets.get') return got;
  if (method === 'presets.expand') return { calls: [lowered], problems: [] };
  if (method === 'presets.save') return { id: 'fly-in-copy', scope: 'library', doc: (params as { doc: unknown }).doc, path: '/lib/fly-in-copy.sagepreset' };
  return { presets: [], problems: [], notes: [] };
};

const farther = { ...copy, params: { ...flyIn.params, distance: { type: 'number', default: 400 } } };

describe('preset editor controller', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  async function opened(reply: (m: string, p?: unknown) => unknown = defaultReply) {
    const f = fakeApp(reply);
    await f.app.commands.dispatch({ type: 'preset.editor.open', id: 'fly-in', scope: 'builtin' });
    const update = (doc: unknown) => f.app.commands.dispatch({ type: 'preset.editor.update', key: f.editor()!.key, doc } as never);
    const saveToTalk = () => f.app.commands.dispatch({ type: 'preset.editor.saveToTalk', key: f.editor()!.key });
    const saveToLibrary = (replace?: boolean) =>
      f.app.commands.dispatch({ type: 'preset.editor.saveToLibrary', key: f.editor()!.key, ...(replace === undefined ? {} : { replace }) });
    return { ...f, update, saveToTalk, saveToLibrary };
  }

  it('opens a copy under a free id, and debounces validation to the last draft of a burst', async () => {
    const f = fakeApp(defaultReply);
    f.app.store.patch('animations', { catalog: [{ id: 'fly-in-copy', name: 'Fly In copy', category: 'entrance', scope: 'library', description: null }] });
    await f.app.commands.dispatch({ type: 'preset.editor.open', id: 'fly-in', scope: 'builtin' });
    expect(f.of('presets.get')[0]?.params).toEqual({ id: 'fly-in', scope: 'builtin' });
    const second = { ...copy, id: 'fly-in-copy-2' };
    expect(f.editor()).toMatchObject({ doc: second, problems: [], status: null });
    for (const dur of [0.7, 0.8, 0.9]) {
      await f.app.commands.dispatch({ type: 'preset.editor.update', key: f.editor()!.key, doc: { ...second, dur } });
      await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS / 2);
    }
    expect(f.of('presets.expand')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS);
    expect(f.of('presets.expand').map((c) => c.params)).toEqual([{ doc: { ...second, dur: 0.9 } }]);
    expect(f.editor()?.doc.dur).toBe(0.9);
  });

  it('passes the doc through unrebuilt, so unknown and reserved members reach presets.expand', async () => {
    const f = await opened();
    const doc = JSON.parse('{"code":"x","params":{"__proto__":{"type":"number","default":1}},"calls":[{"kf":[{"__proto__":1}]}]}');
    const parsed = commandSchema.parse({ type: 'preset.editor.update', key: f.editor()!.key, doc: { ...copy, ...doc } });
    await f.app.commands.dispatch(parsed);
    await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS);
    const sent = (f.of('presets.expand')[0]?.params as { doc: { code: string; params: object; calls: { kf: object[] }[] } }).doc;
    expect(sent.code).toBe('x');
    expect(Object.hasOwn(sent.params, '__proto__')).toBe(true);
    expect(Object.hasOwn(sent.calls[0]!.kf[0]!, '__proto__')).toBe(true);
  });

  it('drops an update or a save sent for a draft that is no longer open, and an open overtaken by a close', async () => {
    const f = await opened();
    const stale = f.editor()!.key;
    await f.app.commands.dispatch({ type: 'preset.editor.close' });
    await f.app.commands.dispatch({ type: 'preset.editor.open', id: 'fly-in', scope: 'builtin' });
    await f.app.commands.dispatch({ type: 'preset.editor.update', key: stale, doc: { ...copy, dur: 5 } });
    await f.app.commands.dispatch({ type: 'preset.editor.saveToLibrary', key: stale });
    expect(f.editor()?.doc.dur).toBe(copy.dur);
    expect(f.of('presets.save')).toHaveLength(0);
    let release = () => {};
    const slow = fakeApp((m, p) => (m === 'presets.get' ? new Promise((r) => { release = () => r(got); }) : defaultReply(m, p)));
    const opening = slow.app.commands.dispatch({ type: 'preset.editor.open', id: 'fly-in', scope: 'builtin' });
    await slow.app.commands.dispatch({ type: 'preset.editor.close' });
    release();
    await opening;
    expect(slow.editor()).toBeNull();
  });

  it('writes a save that resolves after a reopen to nothing but its own draft', async () => {
    let release = () => {};
    const f = await opened((m, p) => (m === 'presets.save' ? new Promise((r) => { release = () => r(defaultReply(m, p)); }) : defaultReply(m, p)));
    const saving = f.saveToLibrary();
    await f.app.commands.dispatch({ type: 'preset.editor.close' });
    await f.app.commands.dispatch({ type: 'preset.editor.open', id: 'fly-in', scope: 'builtin' });
    release();
    await saving;
    expect(f.editor()?.status).toBeNull();
  });

  it('puts the problems presets.expand reports in state, and clears them once fixed', async () => {
    let problems = ['calls.0.dur: unknown identifier "missing"'];
    const f = await opened((m, p) => (m === 'presets.expand' ? { calls: null, problems } : defaultReply(m, p)));
    await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS);
    expect(f.editor()?.problems).toEqual(problems);
    problems = [];
    await f.app.commands.dispatch({ type: 'preset.editor.validate' });
    await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS);
    expect(f.editor()?.problems).toEqual([]);
  });

  it('lists every problem of a structurally invalid draft, from the refusal data', async () => {
    const problems = ['a', 'b', 'c', 'd'];
    const f = await opened((m, p) => {
      if (m !== 'presets.expand') return defaultReply(m, p);
      throw new SidecarError({ kind: 'remote', error: { code: -32040, message: 'the draft is not valid: a; b; c', data: { problems } } });
    });
    await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS);
    expect(f.editor()?.problems).toEqual(problems);
  });

  it('previews the draft through the anim.preview path', async () => {
    const f = await opened();
    await f.update(farther);
    await f.app.commands.dispatch({ type: 'preset.editor.preview', target: 'box' });
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS);
    expect(f.of('presets.expand')[0]?.params).toEqual({ doc: farther });
    expect(f.app.canvas.overlay?.preview).toHaveBeenCalledWith('box', [lowered], false);
  });

  it('shows a preview that cannot play in the editor sheet, not the pane status', async () => {
    const f = await opened();
    vi.mocked(f.app.canvas.overlay!.preview).mockResolvedValue(false);
    await f.app.commands.dispatch({ type: 'preset.editor.preview', target: 'box' });
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS);
    expect(f.editor()?.status).toBe('fly-in-copy cannot be previewed on this element');
    expect(f.app.store.state.animations.status).toBeNull();
  });

  it('saves to this talk as one setPreset edit made by the app', async () => {
    const f = await opened();
    await f.update(farther);
    await f.saveToTalk();
    expect(f.app.editing.apply).toHaveBeenCalledTimes(1);
    expect(f.app.editing.apply).toHaveBeenCalledWith({ op: 'setPreset', args: { id: 'fly-in-copy', preset: { ...farther, made: 'app' } } });
    expect(f.editor()?.status).toBe('Saved Fly In copy to this talk.');
  });

  it('shows why Save to This talk was refused inline', async () => {
    const f = await opened();
    const editing = f.app.editing as { editable: boolean };
    editing.editable = false;
    await f.saveToTalk();
    expect(f.app.editing.apply).not.toHaveBeenCalled();
    expect(f.editor()?.status).toContain('cannot be changed right now');
    editing.editable = true;
    vi.mocked(f.app.editing.apply).mockImplementationOnce(async () => {
      f.app.store.set('error', 'setPreset: calls.0.dur is not a number');
      return undefined;
    });
    await f.saveToTalk();
    expect(f.editor()?.status).toBe('Fly In copy was not saved to this talk: setPreset: calls.0.dur is not a number');
  });

  it('saves to the library through presets.save, and shows a refusal inline', async () => {
    const f = await opened();
    await f.update({ ...copy, made: 'claude' });
    await f.saveToLibrary();
    expect(f.of('presets.save').map((c) => c.params)).toEqual([{ doc: { ...copy, made: 'app' }, replace: false }]);
    expect(f.editor()?.status).toBe('Saved Fly In copy to My library.');
    const refused = await opened((m, p) => {
      if (m === 'presets.save') throw new Error('fly-in-copy is already in the library');
      return defaultReply(m, p);
    });
    await refused.saveToLibrary(true);
    expect(refused.of('presets.save')[0]?.params).toEqual({ doc: { ...copy, made: 'app' }, replace: true });
    expect(refused.editor()?.status).toContain('fly-in-copy is already in the library');
  });

  it('revalidates before either save, and refuses a draft whose problems have not reached the sheet yet', async () => {
    const f = await opened((m, p) => (m === 'presets.expand' ? { calls: null, problems: ['calls.0.at: not a number'] } : defaultReply(m, p)));
    await f.update({ ...copy, dur: 'bad' });
    expect(f.editor()?.problems).toEqual([]);
    await f.saveToTalk();
    await f.saveToLibrary();
    expect(f.app.editing.apply).not.toHaveBeenCalled();
    expect(f.of('presets.save')).toHaveLength(0);
    expect(f.editor()?.problems).toEqual(['calls.0.at: not a number']);
  });

  it('closes the draft, dropping a validation still waiting', async () => {
    const f = await opened();
    await f.app.commands.dispatch({ type: 'preset.editor.close' });
    await vi.advanceTimersByTimeAsync(VALIDATE_DEBOUNCE_MS);
    expect(f.editor()).toBeNull();
    expect(f.of('presets.expand')).toHaveLength(0);
  });
});
