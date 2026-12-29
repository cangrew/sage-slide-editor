import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_THEMES_PATH, LibraryError, ThemeLibrary, builtinThemeDirectory, themeSlug, userThemeDirectory, writeTheme, readTheme,
} from '../src/theme-library.ts';
import { repoRoot } from './support/fixtures.ts';
import { tempDir, write } from './support/temp.ts';

const builtins = join(repoRoot, 'skill/academic-talk-film/assets/themes');
const pkg = (name: string) => join(builtins, `${name}.talktheme`);

function library(trash?: (p: string) => Promise<void>): ThemeLibrary {
  return new ThemeLibrary({ userDirectory: join(tempDir('themes-'), 'user'), builtinDirectory: builtins, ...(trash ? { trash } : {}) });
}

describe('ThemeLibrary', () => {
  it('lists built-ins first, and user themes shadow them', () => {
    const lib = library();
    expect(lib.entries().map((e) => e.id)).toEqual(['sage', 'contrast', 'paper', 'slate']);
    expect(lib.entries().every((e) => e.builtin)).toBe(true);
    // Importing a built-in: its id is taken, so it arrives as paper-2 / "Paper 2".
    const e = lib.importPackage(pkg('paper'));
    expect(e).toMatchObject({ id: 'paper-2', builtin: false });
    expect(e.theme.name).toBe('Paper 2');
    expect(existsSync(join(e.path, 'fonts/fraunces-latin-700-normal.woff2'))).toBe(true);
    expect(readTheme(e.path).id).toBe('paper-2');
    // Replacing keeps the id and shadows the built-in.
    const same = lib.importPackage(pkg('slate'), { replace: true });
    expect(same.id).toBe('slate');
    expect(lib.entries().filter((x) => x.id === 'slate').map((x) => x.builtin)).toEqual([false]);
    // Re-importing a package already in place changes nothing.
    expect(lib.importPackage(same.path, { replace: true }).path).toBe(same.path);
  });

  it('duplicates, refuses to delete built-ins, and trashes user themes', async () => {
    const trashed: string[] = [];
    const lib = library(async (p) => { trashed.push(p); });
    const sage = lib.entries().find((e) => e.id === 'sage')!;
    const copy = lib.duplicate(sage);
    expect(copy.id).toBe('sage-copy');
    expect(copy.theme.name).toBe('SAGE Copy');
    expect(lib.duplicate(sage, 'Mine').theme).toMatchObject({ id: 'mine', name: 'Mine' });
    await expect(lib.delete(sage)).rejects.toEqual(new LibraryError('builtin', 'SAGE'));
    await lib.delete(copy);
    expect(trashed).toEqual([copy.path]);
  });

  it('deletes for good when there is no trash or the trash fails', async () => {
    const lib = library();
    const a = lib.duplicate(lib.entries()[0]!, 'A');
    await lib.delete(a);
    expect(existsSync(a.path)).toBe(false);
    const failing = library(async () => { throw new Error('no trash'); });
    const b = failing.duplicate(failing.entries()[0]!, 'B');
    await failing.delete(b);
    expect(existsSync(b.path)).toBe(false);
    expect(failing.entries().some((e) => e.id === 'b')).toBe(false);
  });

  it('makes unique ids and slugs', () => {
    const lib = library();
    expect(lib.uniqueID('Paper')).toBe('paper-2');
    expect(lib.uniqueID('Fresh Look')).toBe('fresh-look');
    lib.duplicate(lib.entries()[0]!, 'Paper');
    lib.duplicate(lib.entries()[0]!, 'Paper');
    expect(lib.uniqueID('paper')).toBe('paper-4');
    expect(themeSlug('Warm Paper (v2)')).toBe('warm-paper-v2');
    expect(themeSlug('Élan')).toBe('elan');
    expect(themeSlug('!!!')).toBe('theme');
    expect(themeSlug('x'.repeat(100))).toHaveLength(63);
  });

  it('rejects things that are not themes', () => {
    const lib = library();
    const root = tempDir('pkgs-');
    expect(() => lib.importPackage(lib.userDirectory)).toThrow(LibraryError);
    write(join(root, 'bad.talktheme/theme.json'), '{nope');
    expect(() => readTheme(join(root, 'bad.talktheme'))).toThrow(/does not decode/);
    write(join(root, 'old.talktheme/theme.json'), '{"format": "sage-theme/9"}');
    expect(() => readTheme(join(root, 'old.talktheme'))).toThrow('This is not a SAGE theme: its format is sage-theme/9, not sage-theme/1');
    write(join(root, 'short.talktheme/theme.json'), '{"format": "sage-theme/1", "id": "x"}');
    expect(() => readTheme(join(root, 'short.talktheme'))).toThrow(/does not decode/);
    expect(() => readTheme(join(root, 'none.talktheme'))).toThrow('This is not a SAGE theme: it has no readable theme.json');
    expect(new LibraryError('builtin', 'SAGE').message).toBe('“SAGE” is a built-in theme; duplicate it to change it.');
  });

  it('ignores unreadable entries and works without built-ins', () => {
    const user = tempDir('themes-');
    mkdirSync(join(user, 'junk.talktheme'));
    writeFileSync(join(user, 'notes.txt'), 'x');
    const lib = new ThemeLibrary({ userDirectory: user });
    expect(lib.entries()).toEqual([]);
    const imported = lib.importPackage(pkg('sage'));
    expect(imported.id).toBe('sage');
    expect(lib.entries().map((e) => e.id)).toEqual(['sage']);
    expect(new ThemeLibrary({ userDirectory: join(user, 'missing'), builtinDirectory: join(user, 'nope') }).entries()).toEqual([]);
  });

  it('writes theme.json sorted, indented and newline-terminated', () => {
    const dir = tempDir('w-');
    writeTheme(readTheme(pkg('sage')), dir);
    const text = readFileSync(join(dir, 'theme.json'), 'utf8');
    expect(text.endsWith('}\n')).toBe(true);
    expect(text.indexOf('"author"')).toBeLessThan(text.indexOf('"format"'));
    expect(text).toContain('\n  "dark": {');
    expect(JSON.parse(text)).toEqual(JSON.parse(readFileSync(join(pkg('sage'), 'theme.json'), 'utf8')));
  });
});

describe('library locations', () => {
  it('uses SAGE_THEME_LIBRARY or the app data folder', () => {
    expect(userThemeDirectory({ SAGE_THEME_LIBRARY: '/x/themes' }, '/data')).toBe('/x/themes');
    expect(userThemeDirectory({ SAGE_THEME_LIBRARY: '' }, '/data')).toBe('/data/SAGE Talk/Themes');
    expect(userThemeDirectory({}, '/data')).toBe('/data/SAGE Talk/Themes');
  });

  it('finds the first candidate that holds the built-ins', () => {
    const root = tempDir('b-');
    write(join(root, 'a', 'sage.talktheme/theme.json'), '{}');
    expect(builtinThemeDirectory([join(root, 'none'), join(root, 'a'), builtins])).toBe(join(root, 'a'));
    expect(builtinThemeDirectory([join(root, 'none')])).toBeUndefined();
    expect(BUILTIN_THEMES_PATH).toBe('skills/academic-talk-film/assets/themes');
  });
});
