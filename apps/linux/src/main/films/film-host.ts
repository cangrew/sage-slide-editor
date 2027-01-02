// One film's web contents (FilmView.swift): the canvas, the thumbnail renderer, the audience
// screen and the presenter mirror. Rendering always goes through the engine's deterministic
// render(t); this class loads, seeks, plays, snapshots and reads state back. It depends only on
// the few WebContents calls it makes, so tests drive it with a fake.
import type { FilmMessage } from '../../shared/film.ts';
import { captureRetrying } from '../platform/capture.ts';
import { asyncCallSource, classifyLoadFailure, jsNumber, LOAD_RETRY_STEP_MS, MAX_LOAD_RETRIES, parseFilmInfo, type FilmInfo } from './film-info.ts';

/** The WebContents surface a film needs. */
export interface FilmContents {
  readonly id: number;
  isDestroyed(): boolean;
  loadURL(url: string): Promise<void>;
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
  capturePage(): Promise<{ resize(o: { width: number }): { toPNG(): Buffer }; isEmpty(): boolean }>;
  on(event: 'did-fail-load', l: (e: unknown, code: number, desc: string, url: string, isMainFrame: boolean) => void): unknown;
  on(event: 'did-navigate', l: (e: unknown, url: string, httpResponseCode: number) => void): unknown;
  on(event: 'render-process-gone', l: (e: unknown, details: { reason: string }) => void): unknown;
  on(event: 'destroyed', l: () => void): unknown;
}

export interface FilmEvents {
  ready?(info: FilmInfo): void;
  state?(t: number, playing: boolean): void;
  canvas?(message: Record<string, unknown>): void;
  loadError?(message: string): void;
}

const READY_TIMEOUT_MS = 20_000;
const HTTP_NOT_FOUND = 404;

export class FilmHost {
  info: FilmInfo | undefined;
  t = 0;
  playing = false;
  /** Counts engine boots; a reload bumps it. */
  readyCount = 0;
  url: string | undefined;
  readonly events: FilmEvents = {};

  private waiters: ((i: FilmInfo | undefined) => void)[] = [];
  private retries = 0;
  private loadToken = 0;
  private scrubbing = false;
  private scrubNext: { t: number; render: boolean } | undefined;

  constructor(readonly contents: FilmContents, readonly label: string, private readonly timers = { setTimeout, clearTimeout }) {
    contents.on('did-fail-load', (_e, code, desc, url, main) => { if (main) this.failed(code, desc, url); });
    contents.on('did-navigate', (_e, url, status) => { if (status === HTTP_NOT_FOUND) this.failed(-6, 'Not found', url); });
    contents.on('render-process-gone', (_e, d) => { this.release(undefined); this.events.loadError?.(`The film's web content process stopped (${d.reason}).`); });
    contents.on('destroyed', () => this.release(undefined));
  }

  get alive(): boolean { return !this.contents.isDestroyed(); }

  /** Loads a film URL (it carries ?t= and capture itself). */
  load(url: string): void {
    this.url = url;
    this.info = undefined;
    this.retries = 0;
    this.loadToken += 1;
    this.start(url);
  }

  private start(url: string): void {
    if (!this.alive) return;
    // Failures arrive as did-fail-load; the promise's rejection repeats them.
    this.contents.loadURL(url).catch(() => {});
  }

  private failed(code: number, desc: string, url: string): void {
    const kind = classifyLoadFailure(code);
    if (kind === 'superseded') return;
    if (kind === 'retry' && this.retries < MAX_LOAD_RETRIES && url.split('?')[0] === this.url?.split('?')[0]) {
      this.retries += 1;
      const token = this.loadToken, attempt = this.retries, again = this.url!;
      this.timers.setTimeout(() => { if (token === this.loadToken && this.retries === attempt) this.start(again); }, LOAD_RETRY_STEP_MS * attempt);
      return;
    }
    this.events.loadError?.(`The film did not load: ${desc || `error ${code}`}`);
  }

  /** A message from the film's preload (routed here by the FilmRouter). */
  receive(msg: FilmMessage): void {
    switch (msg.kind) {
      case 'ready': {
        const info = parseFilmInfo(msg as unknown as Record<string, unknown>);
        this.info = info;
        this.readyCount += 1;
        this.t = typeof msg.t === 'number' ? msg.t : 0;
        this.events.ready?.(info);
        this.release(info);
        return;
      }
      case 'bc': {
        if (msg.name !== 'talk-sync' || !msg.data || typeof msg.data !== 'object') return;
        const d = msg.data as { t?: unknown; playing?: unknown };
        if (typeof d.t !== 'number') return;
        this.t = d.t;
        this.playing = d.playing === true;
        this.events.state?.(this.t, this.playing);
        return;
      }
      case 'canvas':
        this.events.canvas?.(msg);
        return;
    }
  }

  /** The next engine boot, or the current one if it booted since the last load. */
  waitUntilReady(timeoutMs = READY_TIMEOUT_MS): Promise<FilmInfo | undefined> {
    if (this.info) return Promise.resolve(this.info);
    return new Promise((resolve) => {
      const done = (i: FilmInfo | undefined) => { this.timers.clearTimeout(timer); resolve(i); };
      const timer = this.timers.setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done);
        resolve(undefined);
      }, timeoutMs);
      this.waiters.push(done);
    });
  }

  private release(info: FilmInfo | undefined): void {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f(info);
  }

  // --- driving the engine ------------------------------------------------------------

  seek(t: number): void { this.run(`T.seek(${jsNumber(t)})`); }
  render(t: number): void { this.run(`T.render(${jsNumber(t)})`); }
  next(): void { this.run('T.next()'); }
  prev(): void { this.run('T.prev()'); }
  through(): void { this.run('T.through()'); }
  pause(): void { this.run('T.pause()'); }
  /** Seeks to `from`, then plays and stops at `stopAt` (T.play(stopAt)). */
  playRange(from: number, stopAt: number): void { this.run(`T.seek(${jsNumber(from)}), T.play(${jsNumber(stopAt)})`); }

  /**
   * For a dragged scrubber: at most one seek in flight, intermediate positions dropped, so
   * renders never queue up behind slow paints. `render` draws without touching play state.
   */
  scrub(t: number, render = false): void {
    if (this.scrubbing) { this.scrubNext = { t, render }; return; }
    this.scrubbing = true;
    const settle = () => {
      this.scrubbing = false;
      const n = this.scrubNext;
      this.scrubNext = undefined;
      if (n) this.scrub(n.t, n.render);
    };
    this.eval(`window.T && (T.${render ? 'render' : 'seek'}(${jsNumber(t)}), 0)`).then(settle, settle);
  }

  private run(js: string): void {
    void this.eval(`window.T && (${js}, 0)`).catch(() => {});
  }

  private eval(code: string): Promise<unknown> {
    if (!this.alive) return Promise.resolve(undefined);
    return this.contents.executeJavaScript(code, true);
  }

  /** Runs a function body (it may `await` and `return`) with named arguments. */
  async call(body: string, args: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
    return this.eval(asyncCallSource(body, args));
  }

  /** The current frame as PNG bytes, `width` px wide. */
  async snapshot(width: number): Promise<Buffer | undefined> {
    if (!this.alive) return undefined;
    const img = await captureRetrying(() => this.contents.capturePage());
    if (img.isEmpty()) return undefined;
    return img.resize({ width: Math.round(width) }).toPNG();
  }
}
