import { describe, expect, it } from 'vitest';
import { asyncCallSource, classifyLoadFailure, jsNumber, mergeHolds, parseFilmInfo } from '../src/main/films/film-info.ts';
import { FilmHost, type FilmContents } from '../src/main/films/film-host.ts';

describe('parseFilmInfo', () => {
  it('derives chapter and beat from ids and keeps notes', () => {
    const info = parseFilmInfo({
      duration: 40,
      holds: [{ at: 5, label: 'Title', backup: false, notes: 'Hello', id: 'line.title' }, { at: 9, label: 'X', backup: true, notes: '', id: '' }, 'junk'],
      chapters: [{ id: 'line', label: 'The line', at: 0, dark: true }],
    });
    expect(info).toEqual({
      duration: 40,
      holds: [{ index: 1, at: 5, label: 'Title', backup: false, chapter: 'line', beat: 'line.title', notes: 'Hello' }, { index: 2, at: 9, label: 'X', backup: true }],
      chapters: [{ id: 'line', label: 'The line', at: 0, dark: true }],
    });
    expect(parseFilmInfo({})).toEqual({ holds: [], chapters: [], duration: 0 });
  });
});

describe('mergeHolds', () => {
  it('keeps the sidecar chapter where the engine has none', () => {
    expect(mergeHolds([{ index: 1, at: 2, label: 'a', backup: false }], [{ index: 1, at: 2.0004, label: 'a', backup: false, chapter: 'c' }]))
      .toEqual([{ index: 1, at: 2, label: 'a', backup: false, chapter: 'c' }]);
  });
});

describe('load failures and call source', () => {
  it('classifies Chromium error codes', () => {
    expect([classifyLoadFailure(-3), classifyLoadFailure(-6), classifyLoadFailure(-105)]).toEqual(['superseded', 'retry', 'report']);
  });
  it('wraps a body with named arguments', async () => {
    const src = asyncCallSource('return a + b.n;', { a: 1, b: { n: 2 } });
    expect(await (0, eval)(src)).toBe(3);
    expect(() => asyncCallSource('', { 'a-b': 1 })).toThrow(/bad argument name/);
    expect([jsNumber(1.5), jsNumber(NaN), jsNumber(Infinity)]).toEqual(['1.5', '0', '0']);
  });
});

class FakeContents implements FilmContents {
  readonly id = 7;
  loads: string[] = [];
  evals: string[] = [];
  private handlers = new Map<string, ((...a: any[]) => void)[]>();
  destroyed = false;
  isDestroyed() { return this.destroyed; }
  async loadURL(url: string) { this.loads.push(url); }
  async executeJavaScript(code: string) { this.evals.push(code); return undefined; }
  async capturePage() { return { isEmpty: () => false, resize: () => ({ toPNG: () => Buffer.from('png') }) }; }
  on(event: string, l: (...a: any[]) => void) { this.handlers.set(event, [...(this.handlers.get(event) ?? []), l]); return this; }
  emit(event: string, ...a: unknown[]) { for (const l of this.handlers.get(event) ?? []) l(...a); }
}

const fakeTimers = () => {
  const pending: (() => void)[] = [];
  return { pending, timers: { setTimeout: ((f: () => void) => { pending.push(f); return 0; }) as unknown as typeof setTimeout, clearTimeout: (() => {}) as typeof clearTimeout } };
};

describe('FilmHost', () => {
  it('reports ready and resolves waiters; talk-sync updates t and playing', async () => {
    const c = new FakeContents();
    const host = new FilmHost(c, 'test');
    const seen: string[] = [];
    host.events.ready = (i) => seen.push(`ready ${i.holds.length}`);
    host.events.state = (t, p) => seen.push(`state ${t} ${p}`);
    host.load('sage-film://t1/build/index.html?t=0');
    const waiting = host.waitUntilReady(1000);
    host.receive({ kind: 'ready', t: 2, duration: 10, holds: [{ at: 1, label: 'a', backup: false, notes: '', id: 'c.a' }], chapters: [] });
    expect((await waiting)?.holds.length).toBe(1);
    host.receive({ kind: 'bc', name: 'talk-sync', data: { t: 3.5, playing: true } });
    host.receive({ kind: 'bc', name: 'other', data: { t: 9 } });
    expect(seen).toEqual(['ready 1', 'state 3.5 true']);
    expect([host.t, host.playing, host.readyCount]).toEqual([3.5, true, 1]);
  });

  it('retries a missing file up to three times, ignores superseded loads, reports the rest', () => {
    const c = new FakeContents();
    const { pending, timers } = fakeTimers();
    const host = new FilmHost(c, 'test', timers);
    const errors: string[] = [];
    host.events.loadError = (m) => errors.push(m);
    const url = 'sage-film://t1/build/index.html?t=0';
    host.load(url);
    c.emit('did-fail-load', {}, -3, 'aborted', url, true);
    for (let i = 0; i < 3; i++) { c.emit('did-fail-load', {}, -6, 'missing', url, true); pending.shift()!(); }
    expect(c.loads.length).toBe(4);
    c.emit('did-fail-load', {}, -6, 'missing', url, true);
    c.emit('did-fail-load', {}, -105, 'name not resolved', 'sage-film://t1/x', false); // a subframe: ignored
    expect(errors).toEqual(['The film did not load: missing']);
  });

  it('coalesces scrubs to one in flight and the latest pending', async () => {
    const c = new FakeContents();
    let release!: () => void;
    c.executeJavaScript = async (code: string) => { c.evals.push(code); await new Promise<void>((r) => { release = r; }); return undefined; };
    const host = new FilmHost(c, 'test');
    host.scrub(1); host.scrub(2); host.scrub(3, true);
    expect(c.evals).toEqual(['window.T && (T.seek(1), 0)']);
    release(); await new Promise((r) => setTimeout(r, 0));
    expect(c.evals.at(-1)).toBe('window.T && (T.render(3), 0)');
    expect(c.evals.length).toBe(2);
  });

  it('snapshots and stops driving a destroyed film', async () => {
    const c = new FakeContents();
    const host = new FilmHost(c, 'test');
    expect((await host.snapshot(200))?.toString()).toBe('png');
    c.destroyed = true;
    host.seek(2);
    expect(c.evals).toEqual([]);
    expect(await host.snapshot(200)).toBeUndefined();
  });
});

describe('FilmHost.playRange', () => {
  it('seeks to the start, then plays until the stop time', () => {
    const c = new FakeContents();
    new FilmHost(c, 'test').playRange(4, 9.5);
    expect(c.evals).toEqual(['window.T && (T.seek(4), T.play(9.5), 0)']);
  });
});
