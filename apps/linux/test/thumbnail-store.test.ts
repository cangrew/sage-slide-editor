import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThumbnailCache } from '@sage/app-core/thumbnail-cache';
import type { Hold } from '@sage/app-core/talk-folder';
import { ThumbnailStore, type ThumbFilm, type ThumbRenderer } from '../src/main/thumbs/thumbnail-store.ts';
import { initialThumbs, thumbKey, type ThumbsState } from '../src/shared/state/thumbs.ts';

const hold = (index: number, at: number): Hold => ({ index, at, label: `h${index}`, backup: false });
const HOLDS = [hold(1, 2), hold(2, 5), hold(3, 9)];

/** Renders frames whose fingerprint is `frames[at]` (default: the time), counting snapshots. */
class FakeRenderer implements ThumbRenderer {
  loads: string[] = [];
  order: number[] = [];
  snapshots = 0;
  disposed = false;
  private loaded: string | undefined;
  constructor(public frames: Record<number, string> = {}) {}
  async ensure(_url: string, hash: string) { if (this.loaded !== hash) { this.loads.push(hash); this.loaded = hash; } return true; }
  async fingerprint(at: number) { this.order.push(at); return this.frames[at] ?? `f${at}`; }
  async snapshot() { this.snapshots += 1; return Buffer.from('png'); }
  dispose() { this.disposed = true; }
}

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(cond()).toBe(true);
};

describe('ThumbnailStore', () => {
  let dir: string;
  let renderer: FakeRenderer;
  let published: Omit<ThumbsState, 'collapsed' | 'spine' | 'editError'>;
  let filmHash: string;
  let store: ThumbnailStore;
  const film = (holds: readonly Hold[] = HOLDS): ThumbFilm => ({ path: '/talk/build/index.html', url: 'sage-film://t1/build/index.html?t=0&capture', cacheDir: dir, holds });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'thumbs-test-'));
    renderer = new FakeRenderer();
    published = initialThumbs;
    filmHash = 'aaaa';
    store = new ThumbnailStore({
      renderer: () => renderer,
      server: { open: () => (path, v) => `sage-film://c1/${path.split('/').pop()}?v=${v}`, close: () => {} },
      publish: (p) => { published = p; },
      log: () => {},
      hash: () => filmHash,
    });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('renders every hold of a newly opened film without being asked', async () => {
    // Act
    store.setFilm(film());
    await until(() => !published.busy && published.pending === 0);

    // Assert
    expect(store.rendered).toBe(3);
    expect(published.fresh).toEqual(HOLDS.map((h) => thumbKey(h.at)));
    expect(published.images[thumbKey(5)]?.url).toMatch(/^sage-film:\/\/c1\/aaaa-5\.000\.png\?v=\d+$/);
    expect(published.images[thumbKey(5)]?.fresh).toBe(true);
  });

  it('keeps fresh thumbnails when the same film is set again', async () => {
    // Arrange
    store.setFilm(film());
    await until(() => !published.busy && published.pending === 0);

    // Act
    store.setFilm(film());

    // Assert
    expect(published.pending).toBe(0);
    expect(store.rendered).toBe(3);
    expect(renderer.loads).toEqual(['aaaa']);
  });

  it('after a rebuild re-renders only the frames whose fingerprint changed', async () => {
    // Arrange
    store.setFilm(film());
    await until(() => !published.busy && published.pending === 0);

    // Act
    filmHash = 'bbbb';
    renderer.frames = { 5: 'changed' };
    store.setFilm(film());
    expect(published.images[thumbKey(5)]?.fresh).toBe(false); // the stale one shows until replaced
    await until(() => !published.busy && published.pending === 0);

    // Assert
    expect([store.rendered, store.adopted]).toEqual([4, 2]);
    expect(new ThumbnailCache(dir).status(9, 'bbbb').fresh).toBe(true);
    expect(published.images[thumbKey(9)]?.url).toContain('bbbb-9.000.png');
  });

  it('loads thumbnails already on disk for this film instead of rendering', async () => {
    // Arrange
    store.setFilm(film());
    await until(() => !published.busy && published.pending === 0);
    store.close();

    // Act
    store.setFilm(film());

    // Assert
    expect(store.loadedFromDisk).toBe(3);
    expect(store.rendered).toBe(3);
    expect(published.pending).toBe(0);
  });

  it('moves a requested hold to the front of the queue', async () => {
    // Arrange
    const many = Array.from({ length: 6 }, (_, i) => hold(i + 1, (i + 1) * 3));

    // Act: the first hold starts at once; hold 6 is asked for while it renders.
    store.setFilm(film(many));
    store.request(many[5]!);
    await until(() => !published.busy && published.pending === 0);

    // Assert
    expect(renderer.order.slice(0, 2)).toEqual([3, 18]);
  });

  it('close forgets the film, its images and the renderer', async () => {
    // Arrange
    store.setFilm(film());
    await until(() => !published.busy && published.pending === 0);

    // Act
    store.close();

    // Assert
    expect(published.images).toEqual({});
    expect(store.url(HOLDS[0]!)).toBeUndefined();
    expect(renderer.disposed).toBe(true);
  });
});

describe('thumbKey', () => {
  it('matches the cache key of a hold time', () => {
    expect([thumbKey(5), thumbKey(13.5004), thumbKey(0.1 + 0.2)]).toEqual([5, 13.5004, 0.1 + 0.2].map(ThumbnailCache.timeKey));
  });
});
