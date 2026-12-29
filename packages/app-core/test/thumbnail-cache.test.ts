import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { ThumbnailCache, userCachesDir } from '../src/thumbnail-cache.ts';
import { openTalkFolder, type Hold } from '../src/talk-folder.ts';
import { tempDir, write } from './support/temp.ts';

let root: string;
beforeEach(() => { root = tempDir('sage-thumbs-'); });
const film = (html: string) => write(join(root, 'index.html'), html);
const hold = (index: number, at: number): Hold => ({ index, at, label: '', backup: false });
const bytes = (s: string) => new TextEncoder().encode(s);

describe('ThumbnailCache', () => {
  it('keys hash the film and the time', () => {
    const a = ThumbnailCache.filmHash(film('<p>one</p>'));
    const a2 = ThumbnailCache.filmHash(film('<p>one</p>'));
    const b = ThumbnailCache.filmHash(film('<p>two</p>'));
    expect(a).toBe(a2);
    expect(a).not.toBe(b);
    expect(a.length).toBe(16);
    expect(ThumbnailCache.key(a, 27.600000000000001)).toBe(`${a}-27.600`);
    expect(ThumbnailCache.key(a, 36)).not.toBe(ThumbnailCache.key(b, 36));
    expect(ThumbnailCache.key(a, 36)).not.toBe(ThumbnailCache.key(a, 36.5));
  });

  it('hashes the engine files beside the film too', () => {
    const f = film('<p>same</p>');
    const before = ThumbnailCache.filmHash(f);
    writeFileSync(join(root, 'talk.css'), '/* engine v2 */');
    expect(ThumbnailCache.filmHash(f)).not.toBe(before);
  });

  it('never writes to legacy decks', () => {
    const deck = tempDir('legacy-');
    write(join(deck, 'index.html'));
    write(join(deck, 'talk.js'));
    const dir = ThumbnailCache.directoryFor(openTalkFolder(deck), '/caches');
    expect(dir.startsWith('/caches/legacy-thumbs/')).toBe(true);
    expect(dir.startsWith(deck)).toBe(false);
    expect(ThumbnailCache.directoryFor(openTalkFolder(deck), '/caches')).toBe(dir); // stable per deck path
  });

  it('keeps a beat-format talk cache in .sage', () => {
    const talk = tempDir('beat-');
    write(join(talk, 'talk.json'), '{}');
    expect(ThumbnailCache.directoryFor(openTalkFolder(talk), '/caches').endsWith('.sage/thumbs')).toBe(true);
  });

  it('lives in the talk .sage folder', () => {
    expect(ThumbnailCache.forTalk('/talk').directory).toBe('/talk/.sage/thumbs');
  });

  it('puts user caches under XDG_CACHE_HOME or ~/.cache', () => {
    expect(userCachesDir({ XDG_CACHE_HOME: '/x' }, '/home/u')).toBe('/x/sage-talk');
    expect(userCachesDir({}, '/home/u')).toBe('/home/u/.cache/sage-talk');
    expect(userCachesDir({}, '/home/u', 'other')).toBe('/home/u/.cache/other');
  });

  it('is fresh after store and stale after a rebuild', () => {
    const holds = [hold(1, 5), hold(2, 13.5)];
    const c = ThumbnailCache.forTalk(root);
    expect(c.stale(holds, 'f1').length).toBe(2);
    expect(c.status(5, 'f1')).toStrictEqual({ fresh: false, path: undefined });

    const u = c.store(bytes('png5'), 5, 'f1', 'x');
    expect(c.status(5, 'f1')).toStrictEqual({ fresh: true, path: u });
    expect(c.stale(holds, 'f1').map((h) => h.index)).toStrictEqual([2]);

    // A rebuild: everything is stale, but the old PNG is still shown meanwhile.
    expect(c.stale(holds, 'f2').map((h) => h.index)).toStrictEqual([1, 2]);
    expect(c.status(5, 'f2')).toStrictEqual({ fresh: false, path: u });
  });

  it('adopts unchanged frames, not changed ones', () => {
    const c = ThumbnailCache.forTalk(root);
    c.store(bytes('five'), 5, 'f1', 'frameA');
    c.store(bytes('thirteen'), 13.5, 'f1', 'frameB');

    const same = c.reusable(5, 'frameA');
    expect(same).toBeDefined();
    expect(c.reusable(13.5, 'frameB-edited')).toBeUndefined();
    expect(c.reusable(99, 'frameA')).toBeUndefined();

    const adopted = c.adopt(same!, 5, 'f2', 'frameA');
    expect(c.status(5, 'f2')).toStrictEqual({ fresh: true, path: adopted });
    expect(readFileSync(adopted, 'utf8')).toBe('five');
    expect(c.adopt(adopted, 5, 'f2', 'frameA')).toBe(adopted); // already under the key
    c.store(bytes('thirteen v2'), 13.5, 'f2', 'frameB-edited');
    expect(c.stale([hold(1, 5), hold(2, 13.5)], 'f2')).toStrictEqual([]);
  });

  it('persists its manifest, and prune deletes orphans', () => {
    const c = ThumbnailCache.forTalk(root);
    const before = c.entries;
    c.store(bytes('a'), 5, 'f1', 'fa');
    c.store(bytes('b'), 8, 'f1', 'fb');
    c.store(bytes('a2'), 5, 'f2', 'fa2');
    expect(before).toStrictEqual({}); // snapshots are not mutated
    c.save();

    const reloaded = ThumbnailCache.forTalk(root);
    expect(reloaded.entries).toStrictEqual(c.entries);
    expect(reloaded.reusable(5, 'fa2')).toBeDefined();

    reloaded.prune([5]); // the hold at 8 was deleted from the talk
    expect(readdirSync(reloaded.directory).filter((f) => f.endsWith('.png'))).toStrictEqual(['f2-5.000.png']);
    expect(Object.keys(reloaded.entries).sort()).toStrictEqual(['5.000']);
  });

  it('ignores a manifest from another version, or a broken one', () => {
    const c = ThumbnailCache.forTalk(root);
    mkdirSync(c.directory, { recursive: true });
    writeFileSync(join(c.directory, 'index.json'), '{"version":99,"entries":{"5.000":{"film":"x","file":"x-5.000.png"}}}');
    expect(ThumbnailCache.forTalk(root).entries).toStrictEqual({});
    writeFileSync(join(c.directory, 'index.json'), 'nope');
    expect(ThumbnailCache.forTalk(root).entries).toStrictEqual({});
  });

  it('prune of a missing folder does nothing', () => {
    const c = ThumbnailCache.forTalk(join(root, 'none'));
    c.prune([]);
    expect(existsSync(c.directory)).toBe(false);
  });
});
