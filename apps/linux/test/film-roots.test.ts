import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FilmRoots, filmRequestAllowed, resolveFilmFile } from '../src/main/films/film-roots.ts';

let base = '';
let talk = '';
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'sage-film-')));
  talk = join(base, 'My Talk.talk');
  mkdirSync(join(talk, 'build/assets'), { recursive: true });
  writeFileSync(join(talk, 'build/index.html'), '<p>film</p>');
  writeFileSync(join(talk, 'build/assets/a b.png'), 'png');
  writeFileSync(join(base, 'secret.txt'), 'secret');
  symlinkSync(join(base, 'secret.txt'), join(talk, 'build/escape.txt'));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('FilmRoots', () => {
  it('gives each folder one id and builds encoded URLs with a query', () => {
    const roots = new FilmRoots();
    const id = roots.add(talk);
    expect(roots.add(talk)).toBe(id);
    expect(roots.url(id, 'build/index.html', { t: '12.5', capture: null })).toBe(`sage-film://${id}/build/index.html?t=12.5&capture`);
    expect(roots.url(id, 'build/assets/a b.png')).toBe(`sage-film://${id}/build/assets/a%20b.png`);
    roots.remove(id);
    expect(() => roots.url(id, 'x')).toThrow(/unknown film root/);
  });
});

describe('resolveFilmFile', () => {
  it('serves files inside the talk folder', () => {
    const roots = new FilmRoots();
    const id = roots.add(talk);
    expect(resolveFilmFile(roots, `sage-film://${id}/build/index.html?t=3`)).toBe(join(talk, 'build/index.html'));
    expect(resolveFilmFile(roots, `sage-film://${id}/build/assets/a%20b.png`)).toBe(join(talk, 'build/assets/a b.png'));
  });

  it.each([
    ['an unknown host', 'sage-film://t99/build/index.html'],
    ['another scheme', 'file:///etc/passwd'],
    ['a dot-dot escape', 'sage-film://ID/build/%2e%2e/%2e%2e/secret.txt'],
    ['an encoded slash escape', 'sage-film://ID/..%2f..%2fsecret.txt'],
    ['a symlink out of the folder', 'sage-film://ID/build/escape.txt'],
    ['a missing file', 'sage-film://ID/build/none.js'],
    ['the folder itself', 'sage-film://ID/'],
    ['a NUL byte', 'sage-film://ID/build/index.html%00.png'],
    ['a malformed escape', 'sage-film://ID/build/%E0%A4%A'],
  ])('refuses %s', (_name, url) => {
    const roots = new FilmRoots();
    const id = roots.add(talk);
    expect(resolveFilmFile(roots, url.replace('ID', id))).toBeNull();
  });
});

describe('filmRequestAllowed', () => {
  it('lets a film page load from any talk folder but keeps everything inside it to that folder', () => {
    const roots = new FilmRoots('t');
    const a = roots.add(talk);
    const other = join(base, 'Other.talk');
    mkdirSync(other);
    const b = roots.add(other);
    const page = `sage-film://${a}/build/index.html?t=0`;
    expect(filmRequestAllowed(roots, page, true, 'about:blank')).toBe(true);
    expect(filmRequestAllowed(roots, `sage-film://${a}/build/assets/a%20b.png`, false, page)).toBe(true);
    expect(filmRequestAllowed(roots, `sage-film://${b}/build/index.html`, false, page)).toBe(false); // an iframe or fetch into another root
    expect(filmRequestAllowed(roots, 'sage-film://a1/x.png', false, page)).toBe(false); // an app-window root
    expect(filmRequestAllowed(roots, 'sage-film://t99/x', true, undefined)).toBe(false);
    expect(filmRequestAllowed(roots, 'https://example.org/font.woff2', false, page)).toBe(true); // left to other guards
  });

  it('gives each registry its own id prefix', () => {
    const app = new FilmRoots('a');
    expect(app.add(talk)).toBe('a1');
    expect(() => new FilmRoots('ab')).toThrow(/bad root prefix/);
  });
});
