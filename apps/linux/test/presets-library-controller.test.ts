import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { initialState } from '../src/shared/state.ts';
import type { App } from '../src/main/app.ts';
import { Store } from '../src/main/state/store.ts';
import { CommandRegistry } from '../src/main/commands.ts';
import { installPresetLibrary, type PresetDialogs } from '../src/main/animations/library-controller.ts';
import { commandSchema } from '../src/shared/commands.ts';

vi.mock('electron', () => ({}));
// An unbounded whole-file read of the import would never finish on /proc/self/pagemap.
vi.mock('node:fs/promises', async (orig) => {
  const fs = await orig<typeof import('node:fs/promises')>();
  return { ...fs, readFile: async () => { throw new Error('unbounded read'); } };
});

// Every temp file lives under one folder, removed afterwards: /tmp may be RAM.
const root = mkdtempSync(join(tmpdir(), 'sage-library-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const doc = (id: string) => ({ format: 'sage-preset/1', id, name: 'Pop', category: 'emphasis', dur: 0.3, params: {}, calls: [] });
const written = (id: string, dir: string) => ({ id, scope: 'library', doc: doc(id), path: join(dir, `${id}.sagepreset`) });

function setup(reply: (method: string, params?: unknown) => unknown, dialogs: Partial<PresetDialogs> = {}) {
  const dir = mkdtempSync(join(root, 'sage-presets-'));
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
  return { dir, calls, run, status, trash, reload, editing, store };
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
    const file = join(root, `pop-${process.pid}.sagepreset`);
    writeFileSync(file, JSON.stringify(doc('pop')));
    const t = setup(() => written('pop-2', '/lib'), { chooseImport: async () => file });
    await t.run({ type: 'presets.import' });
    expect(t.calls).toEqual(['presets.import']);
    expect(t.status()).toBe('Imported as pop-2: the library already has pop.');
    expect(t.reload).toHaveBeenCalled();
  });

  it('refuses an over-size import file before any RPC', async () => {
    const file = join(root, `big-${process.pid}.sagepreset`);
    writeFileSync(file, 'x'.repeat(64 * 1024 + 1));
    const endless = join(mkdtempSync(join(root, 'sage-import-')), 'evil.sagepreset');
    symlinkSync('/proc/self/pagemap', endless); // a regular file of size 0 that reads on and on
    for (const path of [file, endless]) {
      const t = setup(() => { throw new Error('no RPC expected'); }, { chooseImport: async () => path });
      await t.run({ type: 'presets.import' });
      expect(t.calls).toEqual([]);
      expect(t.status()).toMatch(/larger than 64 KB/);
    }
  });

  it('refuses to delete a built-in preset', async () => {
    const t = setup(() => { throw new Error('no RPC expected'); });
    await t.run({ type: 'preset.delete', id: 'fade-in', scope: 'builtin' });
    expect(t.calls).toEqual([]);
    expect(t.trash).not.toHaveBeenCalled();
    expect(t.status()).toBe('Only library presets can be deleted.');
  });

  it('trashes only a regular <id>.sagepreset inside the library', async () => {
    const outside = join(mkdtempSync(join(root, 'sage-elsewhere-')), 'pop.sagepreset');
    writeFileSync(outside, '{}');
    const link = (dir: string, to: string) => { const l = join(dir, 'pop.sagepreset'); symlinkSync(to, l); return l; };
    const refusals: [(dir: string) => string, RegExp][] = [
      [() => outside, /not in the preset library/],
      [(dir) => link(dir, outside), /not in the preset library/],
      [(dir) => { writeFileSync(join(dir, 'other.sagepreset'), '{}'); return link(dir, join(dir, 'other.sagepreset')); }, /not a library preset file/],
      [(dir) => { mkdirSync(join(dir, 'pop.sagepreset')); return join(dir, 'pop.sagepreset'); }, /not a library preset file/],
    ];
    for (const [make, refusal] of refusals) {
      let path = '';
      const t = setup(() => listing('', path));
      path = make(t.dir);
      await t.run({ type: 'preset.delete', id: 'pop', scope: 'library' });
      expect(t.trash).not.toHaveBeenCalled();
      expect(t.status()).toMatch(refusal);
    }
    let path = '';
    const t = setup(() => listing('', path));
    path = join(t.dir, 'pop.sagepreset');
    writeFileSync(path, '{}');
    await t.run({ type: 'preset.delete', id: 'pop', scope: 'library' });
    expect(t.trash).toHaveBeenCalledWith(path);
  });

  it('writes the exported text to the path the Save dialog gives', async () => {
    const target = join(mkdtempSync(join(root, 'sage-export-')), 'mine.sagepreset');
    const chooseExport = vi.fn(async (_name: string) => target.replace(/\.sagepreset$/, '')); // typed without it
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
  });

  it('saves a built-in to the library under a free id through import', async () => {
    const seen: unknown[] = [];
    const t = setup((method, params) => { seen.push([method, params]); return method === 'presets.export' ? { text: '{"id":"fade-in"}\n', filename: 'fade-in.sagepreset' } : written('fade-in-2', '/lib'); });
    await t.run({ type: 'preset.saveToLibrary', id: 'fade-in', scope: 'builtin' });
    expect(seen).toEqual([['presets.export', { id: 'fade-in', scope: 'builtin' }], ['presets.import', { text: '{"id":"fade-in"}\n' }]]);
    expect(t.status()).toBe('Saved fade-in to the library as fade-in-2.');
  });

  it('copies into talk.json as one undo step, refused while playing or once read-only', async () => {
    const t = setup(() => ({ id: 'pop', scope: 'library', doc: doc('pop') }));
    t.store.patch('playback', { playing: true });
    await t.run({ type: 'preset.copyToTalk', id: 'pop', scope: 'library' });
    expect(t.status()).toBe('Pause the film to change animations.');
    t.store.patch('playback', { playing: false });
    const u = setup(() => { u.editing.editable = false; return { id: 'pop', scope: 'library', doc: doc('pop') }; });
    await u.run({ type: 'preset.copyToTalk', id: 'pop', scope: 'library' });
    expect([t.editing.apply, u.editing.apply].map((f) => f.mock.calls.length)).toEqual([0, 0]);
    await t.run({ type: 'preset.copyToTalk', id: 'pop', scope: 'library' });
    expect(t.editing.apply).toHaveBeenCalledWith({
      op: 'batch', args: { title: 'Copy Preset to Talk', ops: [{ op: 'setPreset', args: { id: 'pop', preset: doc('pop') } }] },
    });
  });
});
