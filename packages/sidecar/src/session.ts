// session.ts — the open talk: method implementations, build serialization, watcher wiring.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { NotATalkError, type CorePort, type LoadedTalk } from './core-port.ts';
import { sageCore as defaultCore } from './sage-core.ts';
import {
  ErrorCode, RpcError,
  type BuildResult, type BuildTrigger, type BuiltParams, type ChangedParams, type LayoutResult, type OpenParams,
  type OpenResult, type TalkKind, type EditParams, type EditResult, type Inverse,
} from './protocol.ts';
import { applyComputed, applyEdit, applyInverse, type Applied } from './edit.ts';
import type { Patch } from '@sage/core';
import type { Log } from './rpc.ts';
import { TalkWatcher, atomicAppWrite, type ExpectPhase, type WatchBatch, type WriteAuthor } from './watcher.ts';
import {
  ClaudeTurnRecorder, FILE_CAP, logTurn, textDigest as digest, type LogStep, type ReadFile, type TurnRecord, type WriteLog,
} from './claude/turn.ts';

export interface SessionEvents {
  changed: (p: ChangedParams) => void;
  built: (p: BuiltParams) => void;
}

/**
 * A Claude write allowed in canUseTool whose PostToolUse has not run: `pending` counts those
 * writes, `held` keeps the digests of the file when the watcher called it external meanwhile.
 */
interface AwaitingPost { pending: number; held: readonly (string | null)[] }

interface OpenTalk {
  root: string; kind: TalkKind; watcher: TalkWatcher | null; recorder: ClaudeTurnRecorder;
  awaiting: ReadonlyMap<string, AwaitingPost>;
  /** Claude's minimized patches per file, for undo rebase (F7). Dropped with the talk on close. */
  writeLog: WriteLog;
}

/**
 * Reads a talk file for the turn recorder: null when missing, 'tooLarge' (from a stat) over
 * FILE_CAP. A symlink, FIFO or device throws (recorded as binary): reading one could block or never end.
 */
function talkReader(root: string): ReadFile {
  return (rel) => {
    const abs = path.join(root, rel);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(abs);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    if (!st.isFile()) throw new Error(`${rel} is not a regular file`);
    return st.size > FILE_CAP ? 'tooLarge' : fs.readFileSync(abs);
  };
}

/** The digest of a talk file's bytes, or null when it cannot be read as one. */
function fileDigest(root: string, rel: string): string | null {
  try {
    const buf = talkReader(root)(rel);
    return Buffer.isBuffer(buf) ? digest(buf) : null;
  } catch {
    return null;
  }
}

export class Session {
  private talk: OpenTalk | null = null;
  private buildChain: Promise<unknown> = Promise.resolve();
  private changeBuildQueued = false;
  /** Paths written by talk.edit/talk.revert whose rebuild already ran (or is queued). */
  private builtByEdit = new Set<string>();

  constructor(
    private events: SessionEvents,
    private core: CorePort = defaultCore,
    private log: Log = () => {},
    private debounceMs = Number(process.env.SAGE_WATCH_DEBOUNCE_MS ?? 150),
  ) {}

  get root() { return this.talk?.root ?? null; }

  async open({ path: p, watch = true }: OpenParams): Promise<OpenResult> {
    if (!path.isAbsolute(p)) throw new RpcError(ErrorCode.InvalidParams, 'params.path must be absolute');
    await this.close();
    let root: string;
    try { root = fs.realpathSync(p); } catch { throw new RpcError(ErrorCode.NotATalk, `${p} does not exist`); }
    const has = (f: string) => fs.existsSync(path.join(root, f));
    let kind: TalkKind;
    if (has('talk.json')) kind = 'beatFormat';
    else if (has('index.html') && has('talk.js')) kind = 'legacy';
    else throw new RpcError(ErrorCode.NotATalk, `${root} is not a talk folder (expected talk.json, or index.html with talk.js)`);

    this.talk = { root, kind, watcher: null, recorder: new ClaudeTurnRecorder(talkReader(root)), awaiting: new Map(), writeLog: new Map() };
    const result: OpenResult = { kind, root, filmURL: pathToFileURL(path.join(root, kind === 'legacy' ? 'index.html' : 'build/index.html')).href };
    if (kind === 'beatFormat') {
      const loaded = await this.load(); // NotATalk if talk.json is unusable
      const built = await this.enqueueBuild('open');
      result.build = { ok: built.ok, diagnostics: built.diagnostics, ms: built.ms };
      result.holds = built.holds ?? (await this.core.layout(loaded)).holds;
    }
    if (watch) this.setWatching(true);
    this.log('info', `opened ${kind} talk ${root}`);
    return result;
  }

  async close() {
    if (!this.talk) return;
    this.talk.watcher?.stop();
    this.log('info', `closed ${this.talk.root}`);
    this.talk = null;
    this.builtByEdit.clear();
    await this.buildChain.catch(() => {});
  }

  async build(): Promise<BuildResult> {
    this.requireBeatFormat('talk.build');
    const b = await this.enqueueBuild('request');
    return { ok: b.ok, diagnostics: b.diagnostics, ms: b.ms };
  }

  async layout(): Promise<LayoutResult> {
    this.requireBeatFormat('talk.layout');
    return this.core.layout(await this.load());
  }

  setWatching(enabled: boolean): boolean {
    const t = this.requireTalk();
    if (enabled && !t.watcher) {
      t.watcher = new TalkWatcher(t.root, {
        debounceMs: this.debounceMs, onBatch: (b) => this.onBatch(t, b), onExpect: (rel, author, phase) => this.onExpect(t, rel, author, phase), log: this.log,
      });
      t.watcher.start();
    } else if (!enabled && t.watcher) {
      t.watcher.stop();
      t.watcher = null;
    }
    return !!t.watcher;
  }

  /** App-originated write (Phase 3 edits): announced to the watcher, then written atomically. */
  writeFile(rel: string, content: string | Buffer) {
    const t = this.requireTalk();
    atomicAppWrite(t.watcher, t.root, rel, content);
  }

  /**
   * talk.edit: apply one source edit, rebuild, return the inverse (PLAN 4). The Claude bridge's
   * spine tools pass author 'claude', so the watcher reports the change as Claude's (the app
   * badges the beat and clears its own undo stack, as for Claude's file edits).
   */
  async edit(p: EditParams, author: WriteAuthor = 'app'): Promise<EditResult> {
    this.requireBeatFormat('talk.edit');
    const t = this.requireTalk();
    return this.afterWrite(t, applyEdit(t.root, t.watcher, p, author), author);
  }

  /**
   * theme.apply, fonts.add: an edit computed from the current texts of `files` (missing ones
   * read as ''), plus binary files (fonts) written first. Rebuilds and returns the inverse,
   * like talk.edit; the inverse restores the text files only.
   */
  async computedEdit(method: string, files: readonly string[], make: (texts: Readonly<Record<string, string>>) => Patch[],
    binaries: readonly { rel: string; content: Buffer }[] = [], author: WriteAuthor = 'app'): Promise<EditResult> {
    this.requireBeatFormat(method);
    const t = this.requireTalk();
    return this.afterWrite(t, applyComputed(t.root, t.watcher, files, make, binaries, author), author);
  }

  /**
   * talk.revert: apply an inverse, rebased across Claude's logged writes and the open turn's
   * settled ones (talk.changed calls them rebasable before the turn ends); EditConflict when it cannot be.
   */
  async revert(inv: Inverse): Promise<EditResult> {
    this.requireBeatFormat('talk.revert');
    const t = this.requireTalk();
    return this.afterWrite(t, applyInverse(t.root, t.watcher, inv, this.logWithOpenTurn(t)));
  }

  /** The write log plus the open turn's steps so far, leaving out writes still awaiting their PostToolUse. */
  private logWithOpenTurn(t: OpenTalk): WriteLog {
    const record = t.recorder.peek(talkReader(t.root));
    return logTurn(t.writeLog, { ...record, files: record.files.filter((f) => !t.awaiting.has(f.rel)) });
  }

  private async afterWrite(t: OpenTalk, a: Applied, author: WriteAuthor = 'app'): Promise<EditResult> {
    const result: EditResult = { inverse: a.inverse, changed: a.changed, ok: true, diagnostics: [] };
    if (a.stretch) result.stretch = a.stretch;
    if (a.assigned) result.assigned = a.assigned;
    if (!a.changed.length) return result;
    // The watcher will report these paths as 'app'; this build already covers them.
    if (author === 'app') for (const f of a.changed) this.builtByEdit.add(f);
    const b = await this.enqueueBuild('edit');
    result.ok = b.ok;
    result.diagnostics = b.diagnostics;
    if (b.holds) result.holds = b.holds;
    if (this.talk !== t) throw new RpcError(ErrorCode.NoTalkOpen, 'the talk was closed during the edit');
    return result;
  }

  /** Announces a write another author (the Claude bridge) is about to make, so the watcher labels it. */
  expectWrite(rel: string, content: string | Buffer | null, author: WriteAuthor, phase?: ExpectPhase) {
    if (this.talk && author === 'claude' && phase === 'post') this.posted(this.talk, rel, content);
    this.talk?.watcher?.expectWrite(rel, content, author, phase);
  }

  /** A Claude turn starts: the recorder forgets any earlier turn. */
  turnBegin(turn: number) {
    if (!this.talk) return;
    this.talk.awaiting = new Map();
    this.talk.recorder.begin(String(turn));
  }

  /**
   * Claude is about to write `rel` (canUseTool allowed it): capture its before-text. Until its
   * PostToolUse runs, an external label on `rel` may be this very write (an Edit with no prediction).
   */
  claudeWillWrite(rel: string) {
    const t = this.talk;
    if (!t) return;
    const a = t.awaiting.get(rel) ?? { pending: 0, held: [] };
    t.awaiting = new Map(t.awaiting).set(rel, { ...a, pending: a.pending + 1 });
    t.recorder.before(rel);
  }

  /** Ends the turn: waits one debounce, flushes the watcher so external writes are seen, then finishes. */
  async turnEnd(): Promise<TurnRecord | null> {
    const t = this.talk;
    if (!t) return null;
    await new Promise((r) => setTimeout(r, this.debounceMs));
    if (this.talk !== t) return null;
    t.watcher?.flush();
    // A write whose PostToolUse never ran cannot prove its held external labels were its own.
    for (const [rel, a] of t.awaiting) if (a.held.length) t.recorder.noteOther(rel, 'external');
    t.awaiting = new Map();
    const record = t.recorder.finish(talkReader(t.root));
    t.writeLog = logTurn(t.writeLog, record);
    return record;
  }

  /** The logged Claude steps for `rel`, oldest first (empty with no talk open). */
  writeLog(rel: string): readonly LogStep[] { return this.talk?.writeLog.get(rel) ?? []; }

  /** PostToolUse for `rel`: held external labels showing other bytes than Claude's came from another writer. */
  private posted(t: OpenTalk, rel: string, content: string | Buffer | null) {
    const a = t.awaiting.get(rel);
    if (!a) return;
    const mine = content === null ? null : digest(content);
    const held = a.held.filter((d) => d === null || d !== mine);
    const pending = a.pending - 1;
    const next = new Map(t.awaiting);
    if (pending > 0) next.set(rel, { pending, held });
    else {
      next.delete(rel);
      if (held.length) t.recorder.noteOther(rel, 'external');
    }
    t.awaiting = next;
  }

  get kind(): TalkKind | null { return this.talk?.kind ?? null; }

  /** The open talk's talk.json (for the Claude bridge: materials, chapters). */
  async spine() { return (await this.load()).spine; }

  /** Resolves when queued builds have finished (shutdown, tests). */
  idle(): Promise<unknown> { return this.buildChain.catch(() => {}); }

  // -------------------------------------------------------------------------------------

  private requireTalk(): OpenTalk {
    if (!this.talk) throw new RpcError(ErrorCode.NoTalkOpen, 'no talk is open');
    return this.talk;
  }
  private requireBeatFormat(method: string) {
    const t = this.requireTalk();
    if (t.kind !== 'beatFormat') throw new RpcError(ErrorCode.UnsupportedForKind, `${method} is not available for ${t.kind} talks`, { kind: t.kind });
  }

  private async load(): Promise<LoadedTalk> {
    try {
      return await this.core.load(this.requireTalk().root);
    } catch (e) {
      if (e instanceof NotATalkError) throw new RpcError(ErrorCode.NotATalk, e.message);
      throw e;
    }
  }

  /** A 'pre' write by Claude is captured before it lands; an app write makes the file mixed. */
  private onExpect(t: OpenTalk, rel: string, author: WriteAuthor, phase: ExpectPhase) {
    if (this.talk !== t) return;
    if (author === 'app') t.recorder.noteOther(rel, 'app');
    else if (phase === 'pre') t.recorder.before(rel);
  }

  /** An external label: held while Claude's write to `f` awaits its PostToolUse, else the file is mixed. */
  private noteExternal(t: OpenTalk, f: string) {
    const a = t.awaiting.get(f);
    if (!a) return t.recorder.noteOther(f, 'external');
    t.awaiting = new Map(t.awaiting).set(f, { ...a, held: [...a.held, fileDigest(t.root, f)] });
  }

  private onBatch(t: OpenTalk, b: WatchBatch) {
    if (this.talk !== t) return; // stale watcher of a closed talk
    for (const f of b.external) this.noteExternal(t, f);
    if (b.external.length) this.events.changed({ paths: b.external, source: 'external' });
    if (b.app.length) this.events.changed({ paths: b.app, source: 'app' });
    if (b.claude?.length) this.events.changed(this.claudeChanged(t, b.claude));
    // App writes that talk.edit already rebuilt need no second build.
    const covered = !b.external.length && !b.claude?.length && b.app.every((f) => this.builtByEdit.has(f));
    for (const f of b.app) this.builtByEdit.delete(f);
    if (covered) return;
    if (t.kind === 'beatFormat' && !this.changeBuildQueued) {
      this.changeBuildQueued = true;
      void this.enqueueBuild('change').catch((e) => this.log('error', `rebuild failed: ${(e as Error).message}`));
    }
  }

  /**
   * A Claude talk.changed, listing as rebasable the paths only Claude wrote this turn from existing
   * text: logTurn chains their step from the turn's before-text, extending the old chain or starting
   * a fresh one when another writer moved the file between turns. talk.revert chains the open
   * turn's steps the same way, so an undo before the turn ends rebases too.
   */
  private claudeChanged(t: OpenTalk, paths: string[]): ChangedParams {
    const rebasable = paths.filter((f) => t.recorder.cleanBefore(f) !== null);
    return rebasable.length ? { paths, source: 'claude', rebasable } : { paths, source: 'claude' };
  }

  /** Builds run one at a time; change-triggered builds coalesce while one is queued. */
  private enqueueBuild(trigger: BuildTrigger): Promise<BuiltParams> {
    const t = this.talk;
    const run = async (): Promise<BuiltParams> => {
      if (trigger === 'change') this.changeBuildQueued = false;
      if (!t || this.talk !== t) return { ok: false, diagnostics: [], ms: 0, trigger };
      let built: BuiltParams;
      try {
        const loaded = await this.core.load(t.root);
        const res = await this.core.compile(loaded);
        built = { ...res, trigger };
        if (res.ok) {
          const lay = await this.core.layout(loaded);
          built.holds = lay.holds;
          built.diagnostics = [...res.diagnostics, ...lay.diagnostics];
        }
      } catch (e) {
        const code = e instanceof NotATalkError ? 'invalid-spine' : 'build-crashed';
        built = { ok: false, diagnostics: [{ severity: 'error', code, message: (e as Error).message, file: 'talk.json' }], ms: 0, trigger };
      }
      if (this.talk === t) this.events.built(built);
      return built;
    };
    const p = this.buildChain.then(run, run);
    this.buildChain = p.catch(() => {});
    return p;
  }
}
