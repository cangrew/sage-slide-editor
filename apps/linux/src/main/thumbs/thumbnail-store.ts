// Navigator thumbnails (ThumbnailStore.swift): a hidden film seeks to each hold and snapshots
// it, cached on disk by app-core's ThumbnailCache. Rows ask for their hold when they appear;
// every other hold is prefetched behind them. After a rebuild each hold's frame is
// fingerprinted and only snapshotted when that changed: an unchanged frame adopts its PNG.
// Electron stays outside: the renderer and the URL server are injected (tests use fakes).
import { ThumbnailCache } from '@sage/app-core/thumbnail-cache';
import type { Hold } from '@sage/app-core/talk-folder';
import type { ThumbImage, ThumbsState } from '../../shared/state/thumbs.ts';

/** Thumbnail width in px (the Mac's 200 points at 1x). */
export const THUMB_WIDTH = 200;
const SAVE_EVERY = 10;

/** The hidden film that renders thumbnails. */
export interface ThumbRenderer {
  /** Loads the film unless the one with `hash` is loaded; false when it did not boot. */
  ensure(url: string, hash: string): Promise<boolean>;
  /** Seeks to `at` and returns a fingerprint of the visible frame. */
  fingerprint(at: number): Promise<string>;
  /** The current frame as a PNG `width` px wide. */
  snapshot(width: number): Promise<Buffer | undefined>;
  dispose(): void;
}

/** Serves files of a cache folder to the app windows. */
export interface ThumbServer {
  /** Starts serving `dir` (it exists); returns a function giving a file's URL. */
  open(dir: string): (path: string, version: number) => string;
  close(): void;
}

export interface ThumbFilm {
  /** The compiled film file (build/index.html, or a legacy deck's index.html). */
  path: string;
  /** The URL the hidden film loads (with capture). */
  url: string;
  cacheDir: string;
  holds: readonly Hold[];
}

export interface ThumbnailStoreOptions {
  renderer: () => ThumbRenderer;
  server: ThumbServer;
  publish: (state: Omit<ThumbsState, 'collapsed' | 'spine' | 'editError'>) => void;
  log: (text: string) => void;
  /** SAGE_THUMB_TRACE: one line per hold rendered or adopted. */
  trace?: (text: string) => void;
  /** Hashes the film (ThumbnailCache.filmHash); injectable for tests. */
  hash?: (film: string) => string;
}

const key = (h: Hold) => ThumbnailCache.timeKey(h.at);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class ThumbnailStore {
  private cache: ThumbnailCache | undefined;
  private film: ThumbFilm | undefined;
  private filmHash: string | undefined;
  private holds: readonly Hold[] = [];
  private images: ReadonlyMap<string, { path: string; v: number }> = new Map();
  private freshKeys: ReadonlySet<string> = new Set();
  private requested: ReadonlyMap<string, Hold> = new Map();
  private queue: readonly Hold[] = [];
  private renderer: ThumbRenderer | undefined;
  private urlOf: ((path: string, version: number) => string) | undefined;
  private version = 0;
  rendered = 0;
  adopted = 0;
  loadedFromDisk = 0;
  busy = false;

  constructor(private readonly opts: ThumbnailStoreOptions) {}

  /** Holds asked for that are not current yet. */
  get pendingCount(): number { return [...this.requested.keys()].filter((k) => !this.freshKeys.has(k)).length; }

  isFresh(h: Hold): boolean { return this.freshKeys.has(key(h)); }

  /** The app windows' URL of a hold's thumbnail (fresh or stale), if there is one. */
  url(h: Hold): string | undefined {
    const img = this.images.get(key(h));
    return img && this.urlOf ? this.urlOf(img.path, img.v) : undefined;
  }

  /** A talk was opened, rebuilt or its canvas reloaded. Stale thumbnails stay until replaced. */
  setFilm(film: ThumbFilm): void {
    if (this.cache?.directory !== film.cacheDir) {
      // A new cache (a talk was just opened). Requests made before the film was ready stay.
      this.opts.server.close();
      this.cache = new ThumbnailCache(film.cacheDir);
      this.urlOf = this.serve(film.cacheDir);
      this.images = new Map();
      this.queue = [];
    }
    let hash: string | undefined;
    try { hash = (this.opts.hash ?? ThumbnailCache.filmHash)(film.path); } catch (e) { this.opts.log(`thumbs: no film to hash (${message(e)})`); }
    const sameFilm = hash !== undefined && hash === this.filmHash && this.film?.path === film.path;
    this.film = film;
    this.filmHash = hash;
    this.holds = film.holds;
    const times = new Set(film.holds.map(key));
    this.requested = new Map([...this.requested].filter(([k]) => times.has(k)));
    // The same film again (the canvas reloaded without a rebuild): what is fresh stays fresh.
    this.freshKeys = sameFilm ? new Set([...this.freshKeys].filter((k) => times.has(k))) : new Set();
    this.queue = [];
    // The rows on screen first, then every other hold in the background.
    const ordered = [...film.holds].sort((a, b) => a.index - b.index);
    for (const h of ordered) if (this.requested.has(key(h))) this.enqueue(h);
    for (const h of ordered) {
      if (this.requested.has(key(h))) continue;
      this.requested = new Map([...this.requested, [key(h), h]]);
      this.enqueue(h);
    }
    this.publish();
    this.pump();
  }

  close(): void {
    this.cache = undefined;
    this.film = undefined;
    this.filmHash = undefined;
    this.images = new Map();
    this.freshKeys = new Set();
    this.requested = new Map();
    this.queue = [];
    this.holds = [];
    this.urlOf = undefined;
    this.opts.server.close();
    this.renderer?.dispose();
    this.renderer = undefined;
    this.publish();
  }

  /** A navigator row became visible: its hold moves to the front of the queue. */
  request(h: Hold): void {
    const k = key(h);
    if (!this.requested.has(k)) {
      this.requested = new Map([...this.requested, [k, h]]);
      this.enqueue(h);
    }
    const i = this.queue.findIndex((q) => key(q) === k);
    if (i > 0) this.queue = [this.queue[i]!, ...this.queue.slice(0, i), ...this.queue.slice(i + 1)];
    this.publish();
    this.pump();
  }

  /** Asks for every hold (the self-test, and presenting, which shows the next hold). */
  requestAll(): void { for (const h of this.holds) this.request(h); }

  private serve(dir: string): ((path: string, version: number) => string) | undefined {
    try { return this.opts.server.open(dir); } catch (e) { this.opts.log(`thumbs: cannot serve ${dir} (${message(e)})`); return undefined; }
  }

  private setImage(k: string, path: string): void {
    this.version += 1;
    this.images = new Map([...this.images, [k, { path, v: this.version }]]);
  }

  private markFresh(k: string): void {
    this.freshKeys = new Set([...this.freshKeys, k]);
  }

  private enqueue(h: Hold): void {
    const { cache, filmHash } = this;
    if (!cache || !filmHash) return;
    const k = key(h);
    const status = cache.status(h.at, filmHash);
    if (status.fresh) {
      if (!this.freshKeys.has(k)) {
        this.setImage(k, status.path);
        this.markFresh(k);
        this.loadedFromDisk += 1;
      }
      return;
    }
    if (!this.images.has(k) && status.path) this.setImage(k, status.path);
    if (!this.queue.some((q) => q.at === h.at)) this.queue = [...this.queue, h];
  }

  private pump(): void {
    if (this.busy || this.queue.length === 0) return;
    this.busy = true;
    this.publish();
    void this.drain().finally(() => { this.busy = false; this.publish(); });
  }

  private async drain(): Promise<void> {
    let dirty = 0;
    while (this.queue.length > 0) {
      const h = this.queue[0]!;
      this.queue = this.queue.slice(1);
      const { film, filmHash, cache } = this;
      if (!film || !filmHash || !cache) break;
      if (cache.status(h.at, filmHash).fresh) { this.enqueue(h); this.publish(); continue; }
      this.renderer ??= this.opts.renderer();
      if (!(await this.renderer.ensure(film.url, filmHash))) { this.opts.log('thumbs: the film did not boot in the thumbnail renderer'); break; }
      if (this.cache !== cache) continue; // closed or another talk while it loaded
      try {
        if (await this.renderOne(h, cache, filmHash)) dirty += 1;
        if (dirty > 0 && dirty % SAVE_EVERY === 0) cache.save();
      } catch (e) {
        this.opts.log(`thumbs: ${h.at}: ${message(e)}`);
      }
      this.publish();
    }
    if (dirty > 0 && this.cache) {
      try {
        this.cache.prune(this.holds.map((x) => x.at));
        this.cache.save();
      } catch (e) {
        this.opts.log(`thumbs: saving the index failed (${message(e)})`);
      }
    }
  }

  /** Fingerprints the hold's frame; adopts the old PNG when it matches, else snapshots it. */
  private async renderOne(h: Hold, cache: ThumbnailCache, filmHash: string): Promise<boolean> {
    const r = this.renderer!;
    const k = key(h);
    const frame = await r.fingerprint(h.at);
    const old = cache.reusable(h.at, frame);
    this.opts.trace?.(`hold ${h.index} at ${h.at} film ${filmHash} frame ${frame} ${old ? 'adopt' : 'render'}`);
    if (old) {
      const p = cache.adopt(old, h.at, filmHash, frame);
      if (!this.images.has(k) || this.images.get(k)?.path !== p) this.setImage(k, p);
      this.adopted += 1;
    } else {
      const png = await r.snapshot(THUMB_WIDTH);
      if (!png) return false;
      this.setImage(k, cache.store(png, h.at, filmHash, frame));
      this.rendered += 1;
    }
    // The film may have changed while this hold rendered; only then is it stale.
    if (this.filmHash === filmHash && this.cache === cache) this.markFresh(k);
    return true;
  }

  private publish(): void {
    const images: Record<string, ThumbImage> = {};
    if (this.urlOf) {
      for (const [k, img] of this.images) images[k] = { url: this.urlOf(img.path, img.v), fresh: this.freshKeys.has(k) };
    }
    this.opts.publish({
      images, fresh: [...this.freshKeys], rendered: this.rendered, adopted: this.adopted,
      loadedFromDisk: this.loadedFromDisk, busy: this.busy, pending: this.pendingCount,
    });
  }
}
