// PresetLibrary reads: built-in, talk and library presets merged with scope and path, and the
// library folder read defensively (symlinks, over-size, over-deep and invalid files skipped).
// PresetLibrary writes: atomic saves inside the folder, capped imports with id-2 on a clash, exports.
import fs from 'node:fs';
import path from 'node:path';
import { parsePreset, type Preset } from '@sage/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_PRESET_BYTES, PresetLibrary, PresetWriteError, defaultPresetLibrary } from '../src/presets/library.ts';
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

describe('PresetLibrary writes', () => {
  let root: string;
  let lib: string;
  beforeEach(() => {
    root = tempDir('sage-presets-');
    lib = path.join(root, 'presets');
  });
  const library = () => new PresetLibrary({ library: lib, builtins: [builtin('fade')] });
  const files = () => fs.readdirSync(lib).sort();

  it('save creates the folder and writes <id>.sagepreset as canonical JSON', () => {
    const e = library().save(doc('zoom'), false);
    expect(e.path).toBe(path.join(fs.realpathSync(lib), 'zoom.sagepreset'));
    expect(files()).toEqual(['zoom.sagepreset']);
    expect(fs.readFileSync(e.path!, 'utf8')).toBe(library().exportText('zoom', 'library'));
    expect(library().get('zoom', 'library')?.doc).toEqual(builtin('zoom'));
  });

  it('replace false refuses an existing id, replace true overwrites it', () => {
    const l = library();
    l.save(doc('zoom'), false);
    expect(() => l.save(doc('zoom', { name: 'Other' }), false)).toThrow(/already exists/);
    expect(l.get('zoom', 'library')?.doc.name).toBe('Fade');
    l.save(doc('zoom', { name: 'Other' }), true);
    expect(l.get('zoom', 'library')?.doc.name).toBe('Other');
  });

  it('save refuses an invalid doc and a symlinked folder', () => {
    expect(() => library().save(doc('bad', { code: 'x' }), true)).toThrow(PresetWriteError);
    fs.mkdirSync(path.join(root, 'real'));
    fs.symlinkSync(path.join(root, 'real'), lib);
    expect(() => library().save(doc('zoom'), true)).toThrow(/symlink/);
    expect(fs.readdirSync(path.join(root, 'real'))).toEqual([]);
  });

  it('a write never leaves a partial file', () => {
    const l = library();
    l.save(doc('zoom'), false);
    const before = fs.readFileSync(path.join(lib, 'zoom.sagepreset'), 'utf8');
    for (const fn of ['writeSync', 'renameSync'] as const) {
      const spy = vi.spyOn(fs, fn).mockImplementation(() => { throw new Error('disk full'); });
      try { expect(() => l.save(doc('zoom', { name: 'New' }), true)).toThrow(/disk full/); } finally { spy.mockRestore(); }
      expect(files()).toEqual(['zoom.sagepreset']);
      expect(fs.readFileSync(path.join(lib, 'zoom.sagepreset'), 'utf8')).toBe(before);
    }
  });

  it('importText renames a clash to id-2, then id-3, and also clashes with built-ins', () => {
    const l = library();
    const text = JSON.stringify(doc('zoom'));
    expect(l.importText(text).id).toBe('zoom');
    expect(l.importText(text).id).toBe('zoom-2');
    expect(l.importText(text).id).toBe('zoom-3');
    expect(l.importText(JSON.stringify(doc('fade'))).id).toBe('fade-2');
    expect(files()).toEqual(['fade-2.sagepreset', 'zoom-2.sagepreset', 'zoom-3.sagepreset', 'zoom.sagepreset']);
    expect(l.get('zoom-2', 'library')?.doc.id).toBe('zoom-2');
  });

  it('importText applies the size and depth caps and parsePreset', () => {
    const l = library();
    expect(() => l.importText(JSON.stringify(doc('big', { description: 'x'.repeat(70 * 1024) })))).toThrow(/larger than 64 KB/);
    expect(() => l.importText('\u00e9'.repeat(MAX_PRESET_BYTES / 2 + 1))).toThrow(/larger than 64 KB/);
    expect(() => l.importText(`${'['.repeat(17)}${']'.repeat(17)}`)).toThrow(/deeper than 16/);
    expect(() => l.importText('{ nope')).toThrow(PresetWriteError);
    expect(() => l.importText(JSON.stringify(doc('bad', { code: 'x' })))).toThrow(/code/);
    expect(fs.existsSync(lib)).toBe(false);
  });

  it('refuses a preset whose canonical file would be over 64 KB, though its text is under', () => {
    const kf = Array.from({ length: 32 }, () => ({ filter: `blur(${'1'.repeat(210)}px)` }));
    const text = JSON.stringify(doc('big', { calls: Array.from({ length: 8 }, () => ({ fn: 'anim', dur: 'dur', kf })) }));
    expect(Buffer.byteLength(text)).toBeLessThan(MAX_PRESET_BYTES);
    expect(() => library().importText(text)).toThrow(/larger than 64 KB/);
    expect(() => library().save(JSON.parse(text), true)).toThrow(PresetWriteError);
    expect(fs.existsSync(lib) ? files() : []).toEqual([]);
  });

  it('a dangling symlink folder is refused as a symlink', () => {
    fs.mkdirSync(root, { recursive: true });
    fs.symlinkSync(path.join(root, 'nowhere'), lib);
    expect(() => library().save(doc('zoom'), true)).toThrow(PresetWriteError);
    expect(() => library().save(doc('zoom'), true)).toThrow(/symlink/);
  });

  it('save with replace false refuses a built-in id', () => {
    expect(() => library().save(doc('fade'), false)).toThrow(/already exists/);
  });

  it('a long id writes when its file name fits and is refused cleanly when not', () => {
    expect(library().importText(JSON.stringify(doc('a'.repeat(240)))).id).toBe('a'.repeat(240));
    expect(() => library().save(doc('b'.repeat(250)), true)).toThrow(PresetWriteError);
    expect(files()).toEqual([`${'a'.repeat(240)}.sagepreset`]);
  });

  it('replace false never overwrites a file that appears after the check', () => {
    const l = library();
    l.save(doc('zoom'), false);
    const spy = vi.spyOn(l as unknown as { takenIds: () => Set<string> }, 'takenIds').mockReturnValue(new Set());
    try {
      expect(() => l.save(doc('zoom', { name: 'Other' }), false)).toThrow(/already exists/);
      expect(l.importText(JSON.stringify(doc('zoom', { name: 'Other' }))).id).toBe('zoom-2');
    } finally { spy.mockRestore(); }
    expect(l.get('zoom', 'library')?.doc.name).toBe('Fade');
    expect(files()).toEqual(['zoom-2.sagepreset', 'zoom.sagepreset']);
  });

  it('exportText returns canonical JSON that imports back to the same preset', () => {
    const l = library();
    const text = l.exportText('fade', 'builtin')!;
    expect(text).toBe(`${JSON.stringify(builtin('fade'), null, 2)}\n`);
    const e = l.importText(text);
    expect(e.id).toBe('fade-2');
    expect(e.doc).toEqual({ ...builtin('fade'), id: 'fade-2' });
    expect(l.exportText('fade-2', 'library')).toBe(`${JSON.stringify({ ...builtin('fade'), id: 'fade-2' }, null, 2)}\n`);
    expect(l.exportText('pop', 'talk', { pop: doc('pop') })).toBe(`${JSON.stringify(builtin('pop'), null, 2)}\n`);
    expect(l.exportText('nope', 'library')).toBeNull();
  });
});
