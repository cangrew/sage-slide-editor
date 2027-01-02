// PresetLibrary reads: built-in, talk and library presets merged with scope and path, and the
// library folder read defensively (symlinks, over-size, over-deep and invalid files skipped).
import fs from 'node:fs';
import path from 'node:path';
import { parsePreset, type Preset } from '@sage/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_PRESET_BYTES, PresetLibrary, defaultPresetLibrary } from '../src/presets/library.ts';
import { tempDir } from './theme-helpers.ts';

const doc = (id: string, patch: Record<string, unknown> = {}) => ({
  format: 'sage-preset/1', id, name: 'Fade', category: 'entrance', dur: 0.5,
  calls: [{ fn: 'anim', dur: 'dur', kf: [{ opacity: 0 }, { opacity: 1 }] }],
  ...patch,
});
const builtin = (id: string): Preset => parsePreset(doc(id)).preset!;
const write = (dir: string, name: string, text: string) => fs.writeFileSync(path.join(dir, name), text);

describe('defaultPresetLibrary', () => {
  it('honours SAGE_PRESET_LIBRARY, else the platform folder', () => {
    expect(defaultPresetLibrary({ SAGE_PRESET_LIBRARY: '/x/presets' })).toBe('/x/presets');
    expect(defaultPresetLibrary({}, '/home/u', 'linux')).toBe('/home/u/.local/share/sage-talk/presets');
    expect(defaultPresetLibrary({}, '/Users/u', 'darwin')).toBe('/Users/u/Library/Application Support/SAGE Talk/Presets');
  });
});

describe('PresetLibrary reads', () => {
  let root: string;
  let lib: string;
  beforeEach(() => {
    root = tempDir('sage-presets-');
    lib = path.join(root, 'presets');
    fs.mkdirSync(lib);
  });
  const library = (dir = lib) => new PresetLibrary({ library: dir, builtins: [builtin('fly-in'), builtin('fade')] });

  it('lists built-in, then talk, then library presets with scope and path', () => {
    write(lib, 'zoom.sagepreset', JSON.stringify(doc('zoom')));
    write(lib, 'fade.sagepreset', JSON.stringify(doc('fade')));
    write(lib, 'notes.txt', 'ignored');
    const r = library().list({ pop: doc('pop') });
    expect(r.entries.map((e) => `${e.scope}:${e.id}`)).toEqual(['builtin:fly-in', 'builtin:fade', 'talk:pop', 'library:fade', 'library:zoom']);
    expect(r.entries.find((e) => e.scope === 'library' && e.id === 'zoom')!.path).toBe(path.join(fs.realpathSync(lib), 'zoom.sagepreset'));
    expect(r.entries.find((e) => e.scope === 'talk')!.path).toBeUndefined();
    expect(r.notes).toEqual([]);
  });

  it('get finds an entry by id and scope', () => {
    write(lib, 'zoom.sagepreset', JSON.stringify(doc('zoom')));
    const l = library();
    expect(l.get('zoom', 'library')?.doc.id).toBe('zoom');
    expect(l.get('fade', 'builtin')?.scope).toBe('builtin');
    expect(l.get('pop', 'talk', { pop: doc('pop') })?.doc.id).toBe('pop');
    expect(l.get('zoom', 'builtin')).toBeNull();
    expect(l.get('nope', 'library')).toBeNull();
    expect(l.get('zoom', 'bogus' as never)).toBeNull();
    const spy = vi.spyOn(fs, 'readdirSync').mockReturnValue([]);
    try { expect(l.get('zoom', 'library')).toBeNull(); } finally { spy.mockRestore(); }
  });

  it('a missing library folder gives no library presets and no note', () => {
    const r = library(path.join(root, 'absent')).list(undefined);
    expect(r.entries.map((e) => e.id)).toEqual(['fly-in', 'fade']);
    expect(r.notes).toEqual([]);
  });

  it('skips invalid, mismatched, over-size, over-deep and symlinked files with a note', () => {
    write(lib, 'ok.sagepreset', JSON.stringify(doc('ok')));
    write(lib, 'broken.sagepreset', '{ not json');
    write(lib, 'bad.sagepreset', JSON.stringify(doc('bad', { code: 'alert(1)' })));
    write(lib, 'other.sagepreset', JSON.stringify(doc('mismatch')));
    write(lib, 'big.sagepreset', JSON.stringify(doc('big', { description: 'x'.repeat(70 * 1024) })));
    const pad = (n: number) => JSON.stringify(doc('limit')).padEnd(n);
    write(lib, 'limit.sagepreset', pad(MAX_PRESET_BYTES));
    write(lib, 'over.sagepreset', pad(MAX_PRESET_BYTES + 1));
    write(lib, 'deep.sagepreset', `${'['.repeat(17)}${']'.repeat(17)}`);
    write(lib, 'edge.sagepreset', `${'['.repeat(16)}${']'.repeat(16)}`);
    write(root, 'outside.sagepreset', JSON.stringify(doc('outside')));
    fs.symlinkSync(path.join(root, 'outside.sagepreset'), path.join(lib, 'outside.sagepreset'));
    fs.mkdirSync(path.join(lib, 'dir.sagepreset'));
    const r = library().list(undefined);
    expect(r.entries.filter((e) => e.scope === 'library').map((e) => e.id)).toEqual(['limit', 'ok']);
    const note = (file: string) => r.notes.find((n) => n.startsWith(`${file}:`)) ?? '';
    expect(note('broken.sagepreset')).toMatch(/skipped/);
    expect(note('bad.sagepreset')).toMatch(/code/);
    expect(note('other.sagepreset')).toMatch(/does not match/);
    expect(note('big.sagepreset')).toMatch(/larger than 64 KB/);
    expect(note('over.sagepreset')).toMatch(/larger than 64 KB/);
    expect(note('limit.sagepreset')).toBe('');
    expect(note('deep.sagepreset')).toMatch(/deeper than 16/);
    expect(note('edge.sagepreset')).not.toMatch(/deeper/);
    expect(note('edge.sagepreset')).toMatch(/skipped/);
    expect(note('outside.sagepreset')).toMatch(/symlink/);
    expect(note('dir.sagepreset')).toMatch(/not a regular file/);
    expect(library().get('outside', 'library')).toBeNull();
  });

  it('refuses a symlinked library folder', () => {
    write(lib, 'zoom.sagepreset', JSON.stringify(doc('zoom')));
    const link = path.join(root, 'link');
    fs.symlinkSync(lib, link);
    const r = library(link).list(undefined);
    expect(r.entries.some((e) => e.scope === 'library')).toBe(false);
    expect(r.notes.join('\n')).toMatch(/symlink/);
    expect(library(link).get('zoom', 'library')).toBeNull();
  });

  it.skipIf(process.getuid?.() === 0)('an unreadable library folder is a note and keeps the other presets', () => {
    fs.chmodSync(lib, 0o000);
    try {
      const r = library().list({ pop: doc('pop') });
      expect(r.entries.map((e) => `${e.scope}:${e.id}`)).toEqual(['builtin:fly-in', 'builtin:fade', 'talk:pop']);
      expect(r.notes.join('\n')).toMatch(/could not be read/);
    } finally { fs.chmodSync(lib, 0o755); }
  });

  it('never reads outside the folder through an id', () => {
    write(root, 'secret.sagepreset', JSON.stringify(doc('secret')));
    const l = library();
    for (const id of ['../secret', '..', '/etc/passwd', 'a/b', '..%2fsecret', '']) expect(l.get(id, 'library')).toBeNull();
  });
});
