import { describe, expect, it } from 'vitest';
import { request as rpcRequest, notification, response, errorResponse } from '../src/rpc.ts';
import { SidecarClient, SidecarError, type SidecarEvent } from '../src/sidecar-client.ts';
import { schemas } from '../src/sidecar-protocol.ts';
import { holdFromWire } from '../src/talk-folder.ts';
import { edit, revert } from '../src/edit-protocol.ts';
import { FakeFactory, SIGKILL, scriptedSidecar, sleep, until } from './support/fake-transport.ts';

function watch(client: SidecarClient): SidecarEvent[] {
  const events: SidecarEvent[] = [];
  client.subscribe((e) => events.push(e));
  return events;
}

const crash = { reason: 'uncaughtSignal', status: SIGKILL, expected: false } as const;

describe('SidecarClient', () => {
  it('matches responses by id', async () => {
    const f = new FakeFactory();
    const client = new SidecarClient({ transport: f.make });
    client.start();
    const t = f.last;
    const a = client.request('x.a');
    const b = client.request('x.b');
    await until(() => t.sent.length === 2);
    const ids = Object.fromEntries(t.sent.map((m) => [m.method!, m.id!]));
    t.emit(response(ids['x.b']!, 'B'));
    t.emit(response(ids['x.a']!, 'A'));
    expect(await Promise.all([a, b])).toStrictEqual(['A', 'B']);
    expect(t.sent.every((m) => m.jsonrpc === '2.0')).toBe(true);
  });

  it('typed calls decode results', async () => {
    const f = new FakeFactory((t) => (t.onRequest = scriptedSidecar));
    const client = new SidecarClient({ transport: f.make });
    client.start();
    const ping = await client.ping();
    expect(ping.pong && ping.protocol === 1).toBe(true);
    const open = await client.open('/t');
    expect(open.kind).toBe('beatFormat');
    expect(new URL(open.filmURL).pathname).toBe('/t/build/index.html');
    expect(open.holds?.map(holdFromWire)).toStrictEqual([{ index: 1, at: 5, label: 'Title', backup: false, chapter: 'line', beat: 'line.title' }]);
    expect(f.last.sent.at(-1)?.params).toStrictEqual({ path: '/t', watch: true });
  });

  it('setWatching returns the watcher state', async () => {
    const f = new FakeFactory((t) => (t.onRequest = (m) => [response(m.id!, { watching: false })]));
    const client = new SidecarClient({ transport: f.make });
    client.start();
    expect(await client.setWatching(false)).toBe(false);
    expect(f.last.sent[0]!.params).toStrictEqual({ enabled: false });
  });

  it('remote errors throw', async () => {
    const f = new FakeFactory((t) => (t.onRequest = scriptedSidecar));
    const client = new SidecarClient({ transport: f.make });
    client.start();
    await expect(client.layout()).rejects.toMatchObject({ detail: { kind: 'remote', error: { code: -32001, message: 'no talk is open' } } });
    await expect(client.layout()).rejects.toThrow('no talk is open');
  });

  it('a result of the wrong shape is a badResult', async () => {
    const f = new FakeFactory((t) => (t.onRequest = (m) => [response(m.id!, { nope: 1 })]));
    const client = new SidecarClient({ transport: f.make });
    client.start();
    await expect(client.ping()).rejects.toMatchObject({ detail: { kind: 'badResult', method: 'app.ping' } });
  });

  it('requests time out', async () => {
    const f = new FakeFactory();
    const client = new SidecarClient({ transport: f.make, requestTimeoutMs: 50 });
    client.start();
    await expect(client.request('slow.thing')).rejects.toMatchObject({ detail: { kind: 'timeout', method: 'slow.thing' } });
    // A late reply for the timed-out id is ignored, and the client keeps working.
    f.last.emit(response(f.last.sent[0]!.id!, {}));
    f.last.onRequest = scriptedSidecar;
    expect((await client.ping()).pid).toBe(42);
  });

  it('talk.build and edits get the long timeout', async () => {
    const f = new FakeFactory();
    const client = new SidecarClient({ transport: f.make, requestTimeoutMs: 20 });
    client.start();
    const build = client.build();
    const e = edit(client, { op: 'deleteBeat', args: { ref: 'a.b' } });
    const r = revert(client, { patches: [], digests: {} });
    await sleep(60);
    const [b, ed, rv] = f.last.sent;
    f.last.emit(response(b!.id!, { ok: true, diagnostics: [], ms: 3 }));
    const er = { inverse: { patches: [], digests: {} }, changed: [], ok: true, diagnostics: [] };
    f.last.emit(response(ed!.id!, er));
    f.last.emit(response(rv!.id!, er));
    expect((await build).ok).toBe(true);
    expect(await e).toStrictEqual(er);
    expect(await r).toStrictEqual(er);
    expect(rv!.method).toBe('talk.revert');
  });

  it('is not running before start', async () => {
    const client = new SidecarClient({ transport: new FakeFactory().make });
    await expect(client.request('app.ping')).rejects.toMatchObject({ detail: { kind: 'notRunning' } });
    expect(() => client.notify('x')).toThrow(SidecarError);
  });

  it('surfaces notifications in order', async () => {
    const f = new FakeFactory();
    const client = new SidecarClient({ transport: f.make, log: () => {} });
    const log = watch(client);
    client.start();
    // Two notifications split across chunks, the second mid-line.
    const changed = '{"jsonrpc":"2.0","method":"talk.changed","params":{"paths":["scenes/line.html"],"source":"external"}}';
    const built = '{"jsonrpc":"2.0","method":"talk.built","params":{"diagnostics":[],"ms":40,"ok":true,"trigger":"change"}}';
    f.last.emitRaw(changed + '\n' + built.slice(0, 30));
    f.last.emitRaw(built.slice(30) + '\n');
    f.last.emitRaw('garbage\n');
    const notes = log.flatMap((e) => (e.type === 'notification' ? [e] : []));
    expect(notes.map((n) => n.method)).toStrictEqual(['talk.changed', 'talk.built']);
    expect(schemas.changedParams.parse(notes[0]!.params)).toStrictEqual({ paths: ['scenes/line.html'], source: 'external' });
    expect(log[0]).toStrictEqual({ type: 'started', generation: 1 });
  });

  it('termination fails pending requests and is reported', async () => {
    const f = new FakeFactory();
    const client = new SidecarClient({ transport: f.make });
    const log = watch(client);
    client.start();
    const r = client.request('talk.build');
    await until(() => f.last.sent.length > 0);
    f.last.exit(crash);
    await expect(r).rejects.toMatchObject({ detail: { kind: 'terminated', termination: crash } });
    expect(log).toContainEqual({ type: 'terminated', termination: crash });
    expect(client.isRunning).toBe(false);
    await expect(client.request('app.ping')).rejects.toMatchObject({ detail: { kind: 'notRunning' } });
    expect(await client.waitForTermination(10)).toStrictEqual(crash);
  });

  it('stop is an expected termination', async () => {
    const f = new FakeFactory((t) => (t.onRequest = scriptedSidecar));
    const client = new SidecarClient({ transport: f.make });
    const log = watch(client);
    client.start();
    client.start(); // no-op while running
    expect(f.transports.length).toBe(1);
    await client.stop();
    expect(f.last.sent.map((m) => m.method)).toStrictEqual(['app.shutdown']);
    expect(f.last.inputClosed).toBe(true);
    const term = log.find((e) => e.type === 'terminated');
    expect(term?.type === 'terminated' && term.termination.expected).toBe(true);
    await client.stop(); // no-op once stopped
  });

  it('stop escalates to SIGTERM, then SIGKILL, when the sidecar will not exit', async () => {
    const f = new FakeFactory((t) => {
      t.closeInput = () => { t.inputClosed = true; };
      t.terminate = (force) => { if (force) t.exit({ reason: 'uncaughtSignal', status: SIGKILL, expected: false }); };
    });
    const client = new SidecarClient({ transport: f.make });
    const log = watch(client);
    client.start();
    await client.stop(20);
    expect(log.at(-1)).toStrictEqual({ type: 'terminated', termination: { reason: 'uncaughtSignal', status: SIGKILL, expected: true } });
    expect(client.isRunning).toBe(false);
  });

  it('waitForTermination times out while the process lives', async () => {
    const f = new FakeFactory();
    const client = new SidecarClient({ transport: f.make });
    client.start();
    expect(await client.waitForTermination(10)).toBeUndefined();
    client.kill();
    expect(client.isRunning).toBe(false);
  });

  it('restart launches a fresh process and reopens the talk', async () => {
    const f = new FakeFactory((t) => (t.onRequest = scriptedSidecar));
    const client = new SidecarClient({ transport: f.make });
    const log = watch(client);
    client.start();
    await client.open('/t');
    f.last.exit(crash);
    const reopened = await client.restart();
    expect(reopened?.root).toBe('/t');
    expect(f.transports.length).toBe(2);
    expect(f.last.sent.map((m) => m.method)).toStrictEqual(['talk.open']);
    expect(client.launches).toBe(2);
    expect(log).toContainEqual({ type: 'started', generation: 2 });
    // The old process's late output is ignored.
    f.transports[0]!.emitRaw('{"jsonrpc":"2.0","method":"talk.changed","params":{"paths":["x"],"source":"external"}}\n');
    expect(log.some((e) => e.type === 'notification')).toBe(false);
  });

  it('restart without an open talk reopens nothing; close forgets the talk', async () => {
    const f = new FakeFactory((t) => (t.onRequest = scriptedSidecar));
    const client = new SidecarClient({ transport: f.make });
    client.start();
    await client.open('/t');
    await client.close();
    expect(await client.restart()).toBeUndefined();
    expect(f.last.sent).toStrictEqual([]);
  });

  it('answers requests from the sidecar', async () => {
    const f = new FakeFactory();
    const client = new SidecarClient({ transport: f.make });
    client.start();
    f.last.emit(rpcRequest(900, 'app.ask', { tool: 'Write' }));
    await until(() => f.last.sent.length > 0);
    expect(f.last.sent[0]).toStrictEqual(errorResponse(900, { code: -32601, message: 'the app does not handle app.ask' }));

    client.setRequestHandler(async (method, params) => {
      expect(method).toBe('app.ask');
      return { allow: JSON.stringify(params) === '{"tool":"Write"}' };
    });
    f.last.emit(rpcRequest(901, 'app.ask', { tool: 'Write' }));
    await until(() => f.last.sent.length > 1);
    expect(f.last.sent[1]).toStrictEqual(response(901, { allow: true }));
  });

  it('a failing request handler replies with its RPC error, or an internal error', async () => {
    const f = new FakeFactory();
    const client = new SidecarClient({ transport: f.make });
    client.start();
    client.setRequestHandler(async (method) => {
      if (method === 'a') throw new SidecarError({ kind: 'remote', error: { code: -32602, message: 'bad params' } });
      throw new Error('boom');
    });
    f.last.emit(rpcRequest(1, 'a'));
    f.last.emit(rpcRequest(2, 'b'));
    await until(() => f.last.sent.length > 1);
    expect(f.last.sent).toStrictEqual([
      errorResponse(1, { code: -32602, message: 'bad params' }),
      errorResponse(2, { code: -32603, message: 'Error: boom' }),
    ]);
  });

  it('cancellation fails the request', async () => {
    const f = new FakeFactory();
    const client = new SidecarClient({ transport: f.make });
    client.start();
    const ac = new AbortController();
    const r = client.request('talk.build', undefined, { signal: ac.signal });
    await until(() => f.last.sent.length > 0);
    ac.abort();
    await expect(r).rejects.toMatchObject({ detail: { kind: 'cancelled' } });
    const pre = new AbortController();
    pre.abort();
    await expect(client.request('x', undefined, { signal: pre.signal })).rejects.toMatchObject({ detail: { kind: 'cancelled' } });
  });

  it('reports errors from the sidecar that answer no request, and notifies', async () => {
    const logs: string[] = [];
    const f = new FakeFactory();
    const client = new SidecarClient({ transport: f.make, log: (s) => logs.push(s) });
    client.start();
    f.last.emit(errorResponse(undefined, { code: -32700, message: 'parse error' }));
    f.last.emitRaw('nope\n');
    expect(logs.join('\n')).toContain('-32700');
    expect(logs.join('\n')).toContain('undecodable line');
    client.notify('x.y', { a: 1 });
    expect(f.last.sent).toStrictEqual([notification('x.y', { a: 1 })]);
  });

  it('describes its errors like the Swift app', () => {
    const m = (d: ConstructorParameters<typeof SidecarError>[0]) => new SidecarError(d).message;
    expect(m({ kind: 'notRunning' })).toBe('The sidecar is not running.');
    expect(m({ kind: 'launchFailed', reason: 'x' })).toBe('The sidecar could not be started: x');
    expect(m({ kind: 'terminated', termination: crash })).toBe('The sidecar stopped (signal 9).');
    expect(m({ kind: 'terminated', termination: { reason: 'exit', status: 1, expected: false } })).toBe('The sidecar stopped (exit 1).');
    expect(m({ kind: 'timeout', method: 'a' })).toBe('The sidecar did not answer a in time.');
    expect(m({ kind: 'badResult', method: 'a', detail: 'd' })).toBe('Unexpected result for a: d');
    expect(m({ kind: 'cancelled' })).toBe('The request was cancelled.');
  });
});
