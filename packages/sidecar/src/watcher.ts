// watcher.ts — the talk folder watcher (PLAN 6.1: the sidecar's watcher is the source of truth
// for reloads, whoever wrote the file: the app, Claude's Edit tool, talkc, or a terminal).
//
// fs.watch(recursive) is FSEvents on macOS (and native on Windows); on Linux the watcher is a
// TreeWatch (tree-watch.ts), one inotify watch per folder that is not ignored. Events are debounced into batches; build/, .sage/,
// node_modules/, .git/ and editor litter are ignored. A path counts as app-originated when the
// sidecar announced the write beforehand (expectWrite) and the file on disk still has exactly
// the announced content; anything else is external. Matching on content rather than on time
// keeps a terminal edit that lands right after an app write from being mislabelled.
//
// Events that leave a file's size and modification time unchanged are dropped: Dropbox (and
// other sync clients) rewrite extended attributes on files shortly after they are created or
// edited, and each of those would otherwise trigger a rebuild and a canvas reload.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Log } from './rpc.ts';
import { TreeWatch } from './tree-watch.ts';

const IGNORED_DIRS = new Set(['build', '.sage', 'node_modules', '.git']);

/** True for talk-relative POSIX paths the watcher never reports. */
export function isIgnored(rel: string): boolean {
  const parts = rel.split('/');
  if (parts.some((p) => IGNORED_DIRS.has(p))) return true;
  const base = parts[parts.length - 1] ?? '';
  return base === '.DS_Store' || base.endsWith('~') || base.endsWith('.swp') || base.endsWith('.swx') || base.startsWith('.#') || /\.tmp-\d+/.test(base)
    // Claude's Write/Edit tools write `<file>.tmp.<pid>.<hex>` and rename it over the file.
    || /\.tmp\.\d+\.[0-9a-f]+$/.test(base);
}

const signature = (st: fs.Stats) => `${st.size}:${st.mtimeMs}`;
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

/** Who announced an expected write. Claude's edits are announced by the bridge (canUseTool, PostToolUse). */
export type WriteAuthor = 'app' | 'claude';

/** 'pre': announced before the write lands; 'post': re-announced after it (the bridge's PostToolUse). */
export type ExpectPhase = 'pre' | 'post';

/** `claude` is present only when non-empty. */
export interface WatchBatch { app: string[]; external: string[]; claude?: string[] }

export interface WatcherOptions {
  debounceMs?: number;
  /** Defaults to process.platform (tests pin it to exercise the per-folder watcher). */
  platform?: NodeJS.Platform;
  /** How long an announced write stays claimable (ms). */
  expectTtlMs?: number;
  onBatch: (batch: WatchBatch) => void;
  /** Called first thing in expectWrite, while a 'pre' write has not yet touched the disk. A throw is logged and ignored. */
  onExpect?: (rel: string, author: WriteAuthor, phase: ExpectPhase) => void;
  log?: Log;
}

interface Expected { digest: string | null; until: number; author: WriteAuthor }

const RESTART_MS = 250;
const RESTART_MAX_MS = 30_000;
/** Platforms where fs.watch's recursive mode is native (elsewhere it is emulated in JS). */
const NATIVE_RECURSIVE = new Set<NodeJS.Platform>(['darwin', 'win32']);

/** The log line for a watcher failure, with what to do about the ones a user can fix. */
export function watchErrorMessage(e: NodeJS.ErrnoException): string {
  if (e.code === 'ENOSPC') {
    return `watcher error: ${e.message}. The system's inotify watch limit is used up; raise it with `
      + '`sudo sysctl fs.inotify.max_user_watches=524288` (and in /etc/sysctl.d to keep it)';
  }
  if (e.code === 'EMFILE') return `watcher error: ${e.message}. Too many open files; raise \`ulimit -n\``;
  return `watcher error: ${e.message}`;
}

export class TalkWatcher {
  private fsw: { close(): void } | null = null;
  private restartMs = RESTART_MS;
  private restartTimer: NodeJS.Timeout | null = null;
  /** The next start() follows a failure (compare the folder with what was seen before it). */
  private restarting = false;
  private dirty = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private expected = new Map<string, Expected>();
  /** Last seen `size:mtime` per talk-relative file, seeded on start(). */
  private seen = new Map<string, string>();
  private readonly debounceMs: number;
  private readonly expectTtlMs: number;

  constructor(readonly root: string, private opts: WatcherOptions) {
    this.debounceMs = opts.debounceMs ?? 150;
    this.expectTtlMs = opts.expectTtlMs ?? 5_000;
  }

  get running() { return this.fsw !== null; }

  start() {
    if (this.fsw) return;
    // After a failure, edits made while nothing watched are found by comparing with before.
    const before = this.restarting ? this.seen : undefined;
    this.restarting = false;
    this.seed();
    if (before) {
      for (const [rel, sig] of this.seen) if (before.get(rel) !== sig) this.dirty.add(rel);
      for (const rel of before.keys()) if (!this.seen.has(rel)) this.dirty.add(rel);
      this.seen = before; // flush() compares against what was last reported
      if (this.dirty.size) this.schedule();
    }
    try {
      this.fsw = this.open();
      this.restartMs = RESTART_MS;
    } catch (e) {
      this.failed(e as NodeJS.ErrnoException);
    }
  }

  private open(): { close(): void } {
    const onChange = (rel: string | null) => {
      if (rel === null) { this.rescan(); return; }
      if (isIgnored(rel)) return;
      this.dirty.add(rel);
      this.schedule();
    };
    const onError = (e: NodeJS.ErrnoException) => this.failed(e);
    if (!NATIVE_RECURSIVE.has(this.opts.platform ?? process.platform)) {
      const tree = new TreeWatch(this.root, { skipDir: isIgnored, onChange, onError });
      try { tree.start(); } catch (e) { tree.close(); throw e; }
      return tree;
    }
    const w = fs.watch(this.root, { recursive: true, persistent: false }, (_event, filename) => {
      onChange(filename ? filename.toString().split(path.sep).join('/') : null);
    });
    w.on('error', (e) => onError(e as NodeJS.ErrnoException));
    return w;
  }

  /** Stops, then retries with a doubling delay, so a limit that stays exceeded does not spin. */
  private failed(e: NodeJS.ErrnoException) {
    this.opts.log?.('error', `${watchErrorMessage(e)}; retrying in ${this.restartMs / 1000} s`);
    const pending = [...this.dirty];
    this.stop();
    for (const rel of pending) this.dirty.add(rel); // reported once the watcher is back
    this.restarting = true;
    const delay = this.restartMs;
    this.restartMs = Math.min(RESTART_MAX_MS, this.restartMs * 2);
    this.restartTimer = setTimeout(() => { this.restartTimer = null; this.start(); }, delay);
    this.restartTimer.unref();
  }

  /** A change the watcher could not name: compare every file with what was last seen. */
  private rescan() {
    const now = this.snapshot();
    for (const [rel, sig] of now) if (this.seen.get(rel) !== sig) this.dirty.add(rel);
    for (const rel of this.seen.keys()) if (!now.has(rel)) this.dirty.add(rel);
    if (this.dirty.size) this.schedule();
  }

  stop() {
    this.fsw?.close();
    this.fsw = null;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.dirty.clear();
  }

  /** Announces that `author` is about to write (or, with phase 'post', has written) `content` to `rel` (null: delete it). */
  expectWrite(rel: string, content: Buffer | string | null, author: WriteAuthor = 'app', phase: ExpectPhase = 'pre') {
    this.notifyExpect(rel, author, phase);
    this.expected.set(rel, { digest: content === null ? null : hash(content), until: Date.now() + this.expectTtlMs, author });
  }

  /** Runs onExpect so a throwing hook is logged and never blocks the write or its labelling. */
  private notifyExpect(rel: string, author: WriteAuthor, phase: ExpectPhase) {
    try {
      this.opts.onExpect?.(rel, author, phase);
    } catch (e) {
      this.opts.log?.('warn', `onExpect failed for ${rel}: ${(e as Error).message}`);
    }
  }

  /** Forces pending events out now (tests, shutdown). */
  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.dirty.size) return;
    const paths = [...this.dirty].sort();
    this.dirty.clear();
    const batch: WatchBatch = { app: [], external: [] };
    const now = Date.now();
    for (const [k, e] of this.expected) if (e.until < now) this.expected.delete(k);
    for (const rel of paths) {
      const abs = path.join(this.root, rel);
      let st: fs.Stats | null = null;
      try { st = fs.statSync(abs); } catch { /* deleted */ }
      if (st?.isDirectory()) continue; // directory events carry no content change of their own
      if (st) {
        const sig = signature(st);
        if (this.seen.get(rel) === sig) continue; // metadata only (xattrs, permissions): not an edit
        this.seen.set(rel, sig);
      } else {
        this.seen.delete(rel);
      }
      const exp = this.expected.get(rel);
      let digest: string | null = null;
      if (st) { try { digest = hash(fs.readFileSync(abs)); } catch { digest = null; } }
      if (exp && exp.digest === digest) {
        if (exp.author === 'claude') (batch.claude ??= []).push(rel);
        else batch.app.push(rel);
      }
      else {
        if (exp) this.expected.delete(rel); // someone else wrote over our write
        batch.external.push(rel);
      }
    }
    if (batch.app.length || batch.external.length || batch.claude?.length) this.opts.onBatch(batch);
  }

  /** Records every watched file's signature, so later metadata-only events can be told apart. */
  private seed() {
    this.seen = this.snapshot();
  }

  /** Every watched file's `size:mtime`, by talk-relative path. */
  private snapshot(): Map<string, string> {
    const out = new Map<string, string>();
    const walk = (dir: string, prefix: string) => {
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const rel = prefix + e.name;
        if (isIgnored(rel)) continue;
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) walk(abs, rel + '/');
        else if (e.isFile()) { try { out.set(rel, signature(fs.statSync(abs))); } catch { /* raced a delete */ } }
      }
    };
    walk(this.root, '');
    return out;
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.debounceMs);
  }
}

/**
 * Writes a file atomically on behalf of the app (Phase 3 edits go through here): the content is
 * announced to the watcher, written to a temp file under .sage/tmp (ignored), then renamed.
 */
export function atomicAppWrite(watcher: TalkWatcher | null, root: string, rel: string, content: string | Buffer) {
  watcher?.expectWrite(rel, content);
  const tmpDir = path.join(root, '.sage', 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const tmp = path.join(tmpDir, `${path.basename(rel)}.tmp-${process.pid}-${Date.now()}`);
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, path.join(root, rel));
}
