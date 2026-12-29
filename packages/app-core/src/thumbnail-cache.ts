// The navigator's thumbnail cache in `<talk>/.sage/thumbs` (PLAN 5.2; port of ThumbnailCache.swift).
//
// A thumbnail's file name is its key: a hash of the compiled film (`build/index.html`, or a
// legacy deck's `index.html`, plus the engine files beside it) and the hold time,
// `"<film>-<t>.png"`. Every compiled input is inlined in that file, so a key can only be stale
// when the film changed or the hold moved.
//
// A rebuild changes the film hash for every hold, but most frames do not change. So the cache
// also records, per hold time, a fingerprint of the rendered frame (computed by the renderer
// from the visible DOM after `T.seek`). After a rebuild the renderer seeks, fingerprints, and
// only snapshots holds whose fingerprint differs; the others adopt their previous PNG under the
// new key. `index.json` holds those records.

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { stableStringify } from './json.ts';
import type { Hold, TalkFolder } from './talk-folder.ts';

export interface ThumbnailEntry {
  film: string;
  frame?: string;
  file: string;
}

/** What the navigator can show for one hold before any rendering happens. */
export type ThumbnailStatus =
  /** Current for this film. */
  | { fresh: true; path: string }
  /** Rendered from an older film (shown until replaced), or undefined if never rendered. */
  | { fresh: false; path: string | undefined };

const MANIFEST_VERSION = 1;
const manifestSchema = z.object({
  version: z.number(),
  entries: z.record(z.string(), z.object({ film: z.string(), frame: z.string().exactOptional(), file: z.string() })),
});

const hex16 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex').slice(0, 16);

/** Writes through a temp file and a rename, like Swift's `.atomic`. */
function writeAtomic(path: string, data: Uint8Array | string): void {
  const tmp = join(dirname(path), `.${basename(path)}.tmp-${process.pid}`);
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

/** The per-user caches folder for this app ($XDG_CACHE_HOME or ~/.cache). */
export function userCachesDir(environment: Readonly<Record<string, string | undefined>>, home: string, appId = 'sage-talk'): string {
  return join(environment['XDG_CACHE_HOME'] || join(home, '.cache'), appId);
}

export class ThumbnailCache {
  /** Engine files the compiled film loads from beside itself; they change every frame too. */
  static readonly engineFiles = ['talk.js', 'talk.css', 'talk-layout.js', 'edit.js'] as const;

  readonly directory: string;
  private current: Readonly<Record<string, ThumbnailEntry>> = {};

  constructor(directory: string) {
    this.directory = directory;
    try {
      const m = manifestSchema.parse(JSON.parse(readFileSync(this.manifestPath, 'utf8')));
      if (m.version === MANIFEST_VERSION) this.current = m.entries;
    } catch {
      // No manifest yet, or an unreadable one: start empty.
    }
  }

  static forTalk(talkRoot: string): ThumbnailCache {
    return new ThumbnailCache(join(talkRoot, '.sage/thumbs'));
  }

  /**
   * Where a talk's thumbnails live. A sage-talk/1 folder is the app's document, so its cache sits
   * in its own gitignored `.sage/`. A legacy deck is opened read-only and usually lives in a paper
   * repository, so nothing is written next to it: its cache goes under `caches` in a folder named
   * by its path's hash.
   */
  static directoryFor(talk: TalkFolder, caches: string): string {
    if (talk.kind === 'beatFormat') return join(talk.root, '.sage/thumbs');
    return join(caches, 'legacy-thumbs', hex16(resolve(talk.root)));
  }

  /** Record per hold time; a snapshot, replaced on every change. */
  get entries(): Readonly<Record<string, ThumbnailEntry>> { return this.current; }

  private get manifestPath(): string { return join(this.directory, 'index.json'); }

  // Keys

  /** First 16 hex digits of the SHA-256 of the film file, plus the engine files next to it. */
  static filmHash(film: string): string {
    const parts: Uint8Array[] = [readFileSync(film)];
    for (const name of ThumbnailCache.engineFiles) {
      const p = join(dirname(film), name);
      if (existsSync(p)) parts.push(new TextEncoder().encode(`\u0000${name}\u0000`), readFileSync(p));
    }
    return ThumbnailCache.dataHash(Buffer.concat(parts));
  }

  static dataHash(data: Uint8Array): string { return hex16(data); }

  /** The hold time as it appears in keys: millisecond precision, so float noise does not split a key. */
  static timeKey(at: number): string { return at.toFixed(3); }

  static key(film: string, at: number): string { return `${film}-${ThumbnailCache.timeKey(at)}`; }

  path(film: string, at: number): string { return join(this.directory, `${ThumbnailCache.key(film, at)}.png`); }

  // Lookup

  status(at: number, film: string): ThumbnailStatus {
    const exact = this.path(film, at);
    if (existsSync(exact)) return { fresh: true, path: exact };
    const e = this.current[ThumbnailCache.timeKey(at)];
    const old = e ? join(this.directory, e.file) : undefined;
    return { fresh: false, path: old !== undefined && existsSync(old) ? old : undefined };
  }

  /** Holds that need work for this film, in the given order. */
  stale(holds: readonly Hold[], film: string): Hold[] {
    return holds.filter((h) => !this.status(h.at, film).fresh);
  }

  /** The previous PNG for this time if its frame fingerprint matches, to adopt under the new key. */
  reusable(at: number, frame: string): string | undefined {
    const e = this.current[ThumbnailCache.timeKey(at)];
    if (!e || e.frame !== frame) return undefined;
    const p = join(this.directory, e.file);
    return existsSync(p) ? p : undefined;
  }

  // Writing

  private record(at: number, entry: ThumbnailEntry): void {
    this.current = { ...this.current, [ThumbnailCache.timeKey(at)]: entry };
  }

  /** Writes a freshly rendered PNG under its key and records it. */
  store(png: Uint8Array, at: number, film: string, frame?: string): string {
    mkdirSync(this.directory, { recursive: true });
    const p = this.path(film, at);
    writeAtomic(p, png);
    this.record(at, frame === undefined ? { film, file: basename(p) } : { film, frame, file: basename(p) });
    return p;
  }

  /** Re-keys an unchanged frame's PNG for a new film without re-rendering it. */
  adopt(existing: string, at: number, film: string, frame: string): string {
    const p = this.path(film, at);
    if (resolve(existing) !== resolve(p)) {
      rmSync(p, { force: true });
      copyFileSync(existing, p);
    }
    this.record(at, { film, frame, file: basename(p) });
    return p;
  }

  save(): void {
    mkdirSync(this.directory, { recursive: true });
    const text = JSON.stringify(JSON.parse(stableStringify({ version: MANIFEST_VERSION, entries: this.current })), null, 2);
    writeAtomic(this.manifestPath, text);
  }

  /** Drops records for times that are no longer holds and deletes PNGs nothing refers to. */
  prune(keepingTimes: readonly number[]): void {
    const keep = new Set(keepingTimes.map(ThumbnailCache.timeKey));
    this.current = Object.fromEntries(Object.entries(this.current).filter(([k]) => keep.has(k)));
    const referenced = new Set(Object.values(this.current).map((e) => e.file));
    let names: string[];
    try {
      names = readdirSync(this.directory);
    } catch {
      return;
    }
    for (const name of names) {
      if (name.endsWith('.png') && !referenced.has(name)) rmSync(join(this.directory, name), { force: true });
    }
  }
}
