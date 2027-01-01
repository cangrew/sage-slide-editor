import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { initialState } from '../src/shared/state.ts';
import type { App } from '../src/main/app.ts';
import { Store } from '../src/main/state/store.ts';
import { CommandRegistry } from '../src/main/commands.ts';
import { installPresetLibrary, type PresetDialogs } from '../src/main/animations/library-controller.ts';
import { commandSchema } from '../src/shared/commands.ts';

vi.mock('electron', () => ({}));

const doc = (id: string) => ({ format: 'sage-preset/1', id, name: 'Pop', category: 'emphasis', dur: 0.3, params: {}, calls: [] });
const written = (id: string, dir: string) => ({ id, scope: 'library', doc: doc(id), path: join(dir, `${id}.sagepreset`) });

function setup(reply: (method: string, params?: unknown) => unknown, dialogs: Partial<PresetDialogs> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sage-presets-'));
  const calls: string[] = [];
  const client = {
    call: async (method: string, schema: { parse(v: unknown): unknown }, params?: unknown) => {
      calls.push(method);
      return schema.parse(await reply(method, params));
    },
  };
  const store = new Store(initialState);
  const editing = { editable: true, currentSpine: { presets: {} }, apply: vi.fn(async (_op: unknown) => ({ ok: true })) };
  const app = { store, commands: new CommandRegistry(), editing, sidecar: { current: { client } } } as unknown as App;
  const trash = vi.fn(async (_p: string) => {});
  const reload = vi.fn(async () => {});
  installPresetLibrary(app, {
    libraryDir: () => dir, trash, reload,
    dialogs: { chooseImport: async () => undefined, chooseExport: async () => undefined, ...dialogs },
  });
  const run = (c: unknown) => app.commands.dispatch(commandSchema.parse(c));
  const status = () => store.state.animations.status;
  return { dir, calls, run, status, trash, reload, editing };
}

const listing = (dir: string, path: string) => ({
  presets: [
    { id: 'fade-in', scope: 'builtin', name: 'Fade In', category: 'entrance', dur: 0.5 },
    { id: 'pop', scope: 'library', name: 'Pop', category: 'emphasis', dur: 0.3, path },
  ],
  problems: [], notes: [dir],
});

describe('preset library management', () => {
  it('names the renamed id when an import clashes', async () => {
    const file = join(tmpdir(), `pop-${process.pid}.sagepreset`);
    writeFileSync(file, JSON.stringify(doc('pop')));
    const t = setup(() => written('pop-2', '/lib'), { chooseImport: async () => file });
    await t.run({ type: 'presets.import' });
    expect(t.calls).toEqual(['presets.import']);
    expect(t.status()).toBe('Imported as pop-2: the library already has pop.');
    expect(t.reload).toHaveBeenCalled();
  });

  it('refuses an over-size import file before any RPC', async () => {
    const file = join(tmpdir(), `big-${process.pid}.sagepreset`);
    writeFileSync(file, 'x'.repeat(64 * 1024 + 1));
    const t = setup(() => { throw new Error('no RPC expected'); }, { chooseImport: async () => file });
    await t.run({ type: 'presets.import' });
    expect(t.calls).toEqual([]);
    expect(t.status()).toMatch(/larger than 64 KB/);
  });

  it('refuses to delete a built-in preset', async () => {
    const t = setup(() => { throw new Error('no RPC expected'); });
    await t.run({ type: 'preset.delete', id: 'fade-in', scope: 'builtin' });
    expect(t.calls).toEqual([]);
    expect(t.trash).not.toHaveBeenCalled();
    expect(t.status()).toBe('Only library presets can be deleted.');
  });

  it('trashes a library preset inside the library folder', async () => {
    let path = '';
    const t = setup(() => listing('', path));
    path = join(t.dir, 'pop.sagepreset');
    writeFileSync(path, JSON.stringify(doc('pop')));
    await t.run({ type: 'preset.delete', id: 'pop', scope: 'library' });
    expect(t.trash).toHaveBeenCalledWith(path);
    expect(t.reload).toHaveBeenCalled();
  });

  it('never trashes a path outside the library, even through a link', async () => {
    const outside = join(mkdtempSync(join(tmpdir(), 'sage-elsewhere-')), 'pop.sagepreset');
    writeFileSync(outside, '{}');
    for (const make of [(_dir: string) => outside, (dir: string) => { const l = join(dir, 'pop.sagepreset'); symlinkSync(outside, l); return l; }]) {
      let path = '';
      const t = setup(() => listing('', path));
      path = make(t.dir);
      await t.run({ type: 'preset.delete', id: 'pop', scope: 'library' });
      expect(t.trash).not.toHaveBeenCalled();
      expect(t.status()).toMatch(/not in the preset library/);
    }
  });

  it('writes the exported text to the path the Save dialog gives', async () => {
    const target = join(mkdtempSync(join(tmpdir(), 'sage-export-')), 'mine.sagepreset');
    const chooseExport = vi.fn(async (_name: string) => target);
    const t = setup(() => ({ text: '{"id":"pop"}\n', filename: 'pop.sagepreset' }), { chooseExport });
    await t.run({ type: 'preset.export', id: 'pop', scope: 'talk' });
    expect(chooseExport).toHaveBeenCalledWith('pop.sagepreset');
    expect(readFileSync(target, 'utf8')).toBe('{"id":"pop"}\n');
    expect(t.status()).toBe(`Exported pop to ${target}.`);
  });

  it('saves a talk preset to the library without replacing', async () => {
    const seen: unknown[] = [];
    const t = setup((method, params) => { seen.push([method, params]); return method === 'presets.get' ? { id: 'pop', scope: 'talk', doc: doc('pop') } : written('pop', '/lib'); });
    await t.run({ type: 'preset.saveToLibrary', id: 'pop', scope: 'talk' });
    expect(seen).toEqual([['presets.get', { id: 'pop', scope: 'talk' }], ['presets.save', { doc: doc('pop'), replace: false }]]);
    expect(t.status()).toBe('Saved pop to the library.');
  });

  it('copies a library preset into talk.json as one undo step', async () => {
    const t = setup(() => ({ id: 'pop', scope: 'library', doc: doc('pop') }));
    await t.run({ type: 'preset.copyToTalk', id: 'pop', scope: 'library' });
    expect(t.editing.apply).toHaveBeenCalledWith({
      op: 'batch', args: { title: 'Copy Preset to Talk', ops: [{ op: 'setPreset', args: { id: 'pop', preset: doc('pop') } }] },
    });
  });
});
