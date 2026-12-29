// tree-watch.ts: a recursive watcher built from one non-recursive fs.watch per directory, for
// platforms without native recursive watching (Linux: inotify). Node's own `recursive: true`
// emulation on Linux also watches build/, node_modules/, .git/ and .sage/, which burns inotify
// watches on large talks and churns on every rebuild; this one never descends into folders the
// caller skips, and picks up folders created after start.
import fs from 'node:fs';
import path from 'node:path';

export interface TreeWatchOptions {
  /** True for talk-relative POSIX folder paths not to watch. */
  skipDir: (rel: string) => boolean;
  /** A talk-relative POSIX path changed; null means "something changed, rescan". */
  onChange: (rel: string | null) => void;
  onError: (e: NodeJS.ErrnoException) => void;
}

export class TreeWatch {
  private readonly watchers = new Map<string, fs.FSWatcher>();
  private closed = false;

  constructor(readonly root: string, private readonly opts: TreeWatchOptions) {}

  /** Watches root and every folder below it that is not skipped. Throws what fs.watch throws. */
  start() {
    this.addTree('');
  }

  close() {
    this.closed = true;
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
  }

  get size() { return this.watchers.size; }

  private addTree(rel: string) {
    if (this.closed || this.watchers.has(rel)) return;
    const abs = rel ? path.join(this.root, rel) : this.root;
    const w = fs.watch(abs, { persistent: false }, (_event, name) => this.event(rel, name));
    w.on('error', (e) => this.dirError(rel, e as NodeJS.ErrnoException));
    this.watchers.set(rel, w);
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (!this.opts.skipDir(child)) this.addTree(child);
    }
  }

  private event(dirRel: string, name: string | Buffer | null) {
    if (this.closed) return;
    if (!name) { this.opts.onChange(null); return; }
    const rel = dirRel ? `${dirRel}/${name.toString()}` : name.toString();
    this.opts.onChange(rel);
    if (this.watchers.has(rel)) {
      // A watched folder was renamed or removed: drop its watchers; a rescan sorts out its files.
      if (!fs.existsSync(path.join(this.root, rel))) this.dropTree(rel);
      return;
    }
    let st: fs.Stats | null = null;
    try { st = fs.statSync(path.join(this.root, rel)); } catch { return; }
    if (!st.isDirectory() || this.opts.skipDir(rel)) return;
    // A new folder: its files may have landed before the watch did, so report them too.
    try { this.addTree(rel); } catch (e) { this.opts.onError(e as NodeJS.ErrnoException); return; }
    this.opts.onChange(null);
  }

  private dirError(rel: string, e: NodeJS.ErrnoException) {
    if (rel && !fs.existsSync(path.join(this.root, rel))) { this.dropTree(rel); return; }
    this.opts.onError(e);
  }

  private dropTree(rel: string) {
    for (const [k, w] of this.watchers) {
      if (k === rel || k.startsWith(rel + '/')) { w.close(); this.watchers.delete(k); }
    }
  }
}
