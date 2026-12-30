import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TalkWatcher, atomicAppWrite, isIgnored, watchErrorMessage, type WatchBatch } from '../src/watcher.ts';
import { TreeWatch } from '../src/tree-watch.ts';
import { eventually, tempTalk } from './helpers.ts';

describe('isIgnored', () => {
  it.each([
    ['build/index.html', true], ['.sage/thumbs/1.png', true], ['node_modules/x/y.js', true], ['scenes/.DS_Store', true],
    ['beats/line.js~', true], ['beats/.line.js.swp', true], ['.sage/tmp/a.tmp-1-2', true], ['scenes/line.html.tmp.84781.bc19e2d964ab', true], ['scenes/a.tmp.html', false],
    ['scenes/line.html', false], ['talk.json', false], ['assets/faces/a.jpg', false], ['lib/builder.js', false],
  ])('%s -> %s', (rel, want) => expect(isIgnored(rel)).toBe(want));
});

const hasSetfattr = (() => { try { execFileSync('which', ['setfattr'], { stdio: 'ignore' }); return true; } catch { return false; } })();

// TreeWatch is only used on Linux; macOS fs.watch reports the folders that existed before start.
describe.skipIf(process.platform !== 'linux')('TreeWatch (the per-folder watcher used on Linux)', () => {
  it('skips ignored folders, and reports files in folders created after start', async () => {
    const t = tempTalk();
    const seen: (string | null)[] = [];
    fs.mkdirSync(path.join(t.root, 'build/deep'), { recursive: true });
    fs.mkdirSync(path.join(t.root, 'node_modules/x'), { recursive: true });
    const tree = new TreeWatch(t.root, { skipDir: isIgnored, onChange: (r) => seen.push(r), onError: (e) => { throw e; } });
    try {
      tree.start();
      const dirs = tree.size;
      fs.writeFileSync(path.join(t.root, 'build/deep/x.html'), 'x');
      fs.mkdirSync(path.join(t.root, 'scenes/extra'));
      fs.writeFileSync(path.join(t.root, 'scenes/extra/a.html'), 'a');
      await eventually(() => tree.size === dirs + 1, 4000, 'the new folder is watched');
      fs.writeFileSync(path.join(t.root, 'scenes/extra/b.html'), 'b');
      await eventually(() => seen.includes('scenes/extra/b.html'), 4000, 'a file in the new folder');
      expect(seen.filter((r) => r?.startsWith('build') || r?.startsWith('node_modules'))).toEqual([]);
      fs.rmSync(path.join(t.root, 'scenes/extra'), { recursive: true });
      await eventually(() => tree.size === dirs, 4000, 'the removed folder is dropped');
    } finally { tree.close(); t.cleanup(); }
  });
});

describe('watchErrorMessage', () => {
  it('says how to raise the inotify limit', () => {
    const e = Object.assign(new Error('ENOSPC: System limit for number of file watchers reached'), { code: 'ENOSPC' });
    expect(watchErrorMessage(e)).toMatch(/fs\.inotify\.max_user_watches/);
    expect(watchErrorMessage(Object.assign(new Error('boom'), { code: 'EIO' }))).toBe('watcher error: boom');
  });
});

describe('TalkWatcher', () => {
  let stop = () => {};
  afterEach(() => stop());

  function start() {
    const t = tempTalk();
    const batches: WatchBatch[] = [];
    const w = new TalkWatcher(t.root, { debounceMs: 80, onBatch: (b) => batches.push(b) });
    w.start();
    stop = () => { w.stop(); t.cleanup(); };
    return { root: t.root, w, batches };
  }
  const settle = () => new Promise((r) => setTimeout(r, 300)); // let FSEvents deliver the copy's tail

  it('after a watcher failure, reports the edits made while it was down', async () => {
    const { root, w, batches } = start();
    await settle();
    batches.length = 0;
    (w as unknown as { failed(e: Error): void }).failed(Object.assign(new Error('ENOSPC: limit'), { code: 'ENOSPC' }));
    expect(w.running).toBe(false);
    fs.appendFileSync(path.join(root, 'theme.css'), '\n/* while down */\n');
    await eventually(() => w.running && batches.find((b) => b.external.includes('theme.css')), 8000, 'the edit made while down');
  });

  it('reports a file written into a folder created after start', async () => {
    const { root, batches } = start();
    await settle();
    batches.length = 0;
    fs.mkdirSync(path.join(root, 'scenes/new'));
    fs.writeFileSync(path.join(root, 'scenes/new/x.html'), '<p>x</p>');
    await eventually(() => batches.find((x) => x.external.includes('scenes/new/x.html')), 8000, 'the new file');
  });

  it('labels an unannounced write external, and ignores build/', async () => {
    const { root, batches } = start();
    await settle();
    batches.length = 0;
    fs.mkdirSync(path.join(root, 'build'), { recursive: true });
    fs.writeFileSync(path.join(root, 'build/index.html'), 'x');
    fs.appendFileSync(path.join(root, 'scenes/line.html'), '\n<!-- external -->\n');
    const b = await eventually(() => batches.find((x) => x.external.includes('scenes/line.html')), 8000, 'external batch');
    expect(b.app).toEqual([]);
    expect(batches.flatMap((x) => [...x.app, ...x.external]).filter((p) => p.startsWith('build'))).toEqual([]);
  });

  it('labels an announced atomic write app, and a later different write external', async () => {
    const { root, w, batches } = start();
    await settle();
    batches.length = 0;
    atomicAppWrite(w, root, 'beats/line.js', '// app edit\n');
    const a = await eventually(() => batches.find((x) => x.app.includes('beats/line.js')), 8000, 'app batch');
    expect(a.external).toEqual([]);
    expect(fs.existsSync(path.join(root, '.sage/tmp'))).toBe(true);
    batches.length = 0;
    fs.writeFileSync(path.join(root, 'beats/line.js'), '// terminal edit\n');
    await eventually(() => batches.find((x) => x.external.includes('beats/line.js')), 8000, 'external batch');
  });

  it('flush() classifies by content, independent of FSEvents timing', () => {
    const t = tempTalk();
    stop = t.cleanup;
    const batches: WatchBatch[] = [];
    const w = new TalkWatcher(t.root, { onBatch: (b) => batches.push(b) });
    w.expectWrite('talk.json', fs.readFileSync(path.join(t.root, 'talk.json')));
    w.expectWrite('theme.css', 'something else');
    (w as unknown as { dirty: Set<string> }).dirty = new Set(['talk.json', 'theme.css', 'scenes']);
    w.flush();
    expect(batches).toEqual([{ app: ['talk.json'], external: ['theme.css'] }]);
  });

  it('ignores metadata-only changes such as a sync client rewriting xattrs', async () => {
    const { root, batches } = start();
    await settle();
    batches.length = 0;
    const file = path.join(root, 'theme.css');
    fs.chmodSync(file, 0o600); // metadata only, like Dropbox's com.dropbox.attrs rewrite
    if (process.platform === 'darwin') execFileSync('xattr', ['-w', 'com.example.sync', 'x', path.join(root, 'talk.json')]);
    else if (hasSetfattr) {
      try { execFileSync('setfattr', ['-n', 'user.sync', '-v', 'x', path.join(root, 'talk.json')], { stdio: 'ignore' }); } catch { /* no user xattrs on this file system */ }
    }
    await settle();
    expect(batches).toEqual([]);
    fs.appendFileSync(file, '\n/* edit */\n');
    await eventually(() => batches.find((b) => b.external.includes('theme.css')), 4_000, 'the real edit');
  });

  it('calls onExpect with the pre phase before atomicAppWrite writes', () => {
    const t = tempTalk();
    stop = t.cleanup;
    const file = path.join(t.root, 'beats/line.js');
    const before = fs.readFileSync(file, 'utf8');
    const calls: { rel: string; author: string; phase: string; onDisk: string }[] = [];
    const w = new TalkWatcher(t.root, {
      onBatch: () => {},
      onExpect: (rel, author, phase) => calls.push({ rel, author, phase, onDisk: fs.readFileSync(file, 'utf8') }),
    });
    atomicAppWrite(w, t.root, 'beats/line.js', '// app edit\n');
    w.expectWrite('theme.css', 'after the fact', 'claude', 'post');
    expect(calls).toEqual([
      { rel: 'beats/line.js', author: 'app', phase: 'pre', onDisk: before },
      { rel: 'theme.css', author: 'claude', phase: 'post', onDisk: '// app edit\n' },
    ]);
  });

  it('logs a throwing onExpect and still writes and labels the file as the app\'s', () => {
    const t = tempTalk();
    stop = t.cleanup;
    const batches: WatchBatch[] = [];
    const logs: { level: string; msg: string }[] = [];
    const w = new TalkWatcher(t.root, {
      onBatch: (b) => batches.push(b),
      onExpect: () => { throw new Error('recorder broke'); },
      log: (level, msg) => logs.push({ level, msg }),
    });
    expect(() => atomicAppWrite(w, t.root, 'beats/line.js', '// app edit\n')).not.toThrow();
    expect(fs.readFileSync(path.join(t.root, 'beats/line.js'), 'utf8')).toBe('// app edit\n');
    expect(logs).toEqual([{ level: 'warn', msg: 'onExpect failed for beats/line.js: recorder broke' }]);
    (w as unknown as { dirty: Set<string> }).dirty = new Set(['beats/line.js']);
    w.flush();
    expect(batches).toEqual([{ app: ['beats/line.js'], external: [] }]);
  });

  it('labels writes announced by Claude separately from the app\'s', () => {
    const t = tempTalk();
    stop = t.cleanup;
    const batches: WatchBatch[] = [];
    const w = new TalkWatcher(t.root, { onBatch: (b) => batches.push(b) });
    fs.writeFileSync(path.join(t.root, 'scenes/line.html'), 'claude wrote this');
    w.expectWrite('scenes/line.html', 'claude wrote this', 'claude');
    w.expectWrite('talk.json', fs.readFileSync(path.join(t.root, 'talk.json')), 'app');
    w.expectWrite('theme.css', 'predicted, but a terminal won', 'claude');
    (w as unknown as { dirty: Set<string> }).dirty = new Set(['scenes/line.html', 'talk.json', 'theme.css']);
    w.flush();
    expect(batches).toEqual([{ app: ['talk.json'], external: ['theme.css'], claude: ['scenes/line.html'] }]);
  });
});
