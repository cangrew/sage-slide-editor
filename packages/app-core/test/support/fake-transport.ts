// An in-memory sidecar (port of FakeTransport/FakeFactory in SidecarClientTests.swift). Tests
// script replies with `onRequest`, or push lines with `emit`.
import { expect } from 'vitest';
import { decodeMessage, encodeLine, response, errorResponse, type RPCMessage } from '../../src/rpc.ts';
import type { SidecarTermination, SidecarTransport, TransportEvent } from '../../src/sidecar-client.ts';
import { SidecarError } from '../../src/sidecar-client.ts';
import type { JSONValue } from '../../src/json.ts';

export const SIGTERM = 15;
export const SIGKILL = 9;

export class FakeTransport implements SidecarTransport {
  sent: RPCMessage[] = [];
  inputClosed = false;
  onRequest: (m: RPCMessage) => RPCMessage[] = () => [];
  private sink: ((e: TransportEvent) => void) | undefined;

  start(sink: (e: TransportEvent) => void): void {
    this.sink = sink;
  }

  send(line: string): void {
    if (!this.sink || this.inputClosed) throw new SidecarError({ kind: 'notRunning' });
    expect(line.endsWith('\n')).toBe(true);
    const msg = decodeMessage(line.slice(0, -1));
    this.sent = [...this.sent, msg];
    for (const reply of this.onRequest(msg)) this.emit(reply);
  }

  emit(msg: RPCMessage): void {
    this.emitRaw(encodeLine(msg));
  }

  emitRaw(text: string): void {
    this.sink?.({ type: 'data', chunk: new TextEncoder().encode(text) });
  }

  exit(termination: SidecarTermination): void {
    const s = this.sink;
    this.sink = undefined;
    s?.({ type: 'closed', termination });
  }

  closeInput(): void {
    this.inputClosed = true;
    this.exit({ reason: 'exit', status: 0, expected: false });
  }

  terminate(force: boolean): void {
    this.exit({ reason: 'uncaughtSignal', status: force ? SIGKILL : SIGTERM, expected: false });
  }
}

/** Hands out a fresh FakeTransport per launch and remembers them. */
export class FakeFactory {
  transports: FakeTransport[] = [];
  constructor(private readonly configure: (t: FakeTransport) => void = () => {}) {}
  get last(): FakeTransport {
    const t = this.transports.at(-1);
    if (!t) throw new Error('no transport made yet');
    return t;
  }
  make = (): SidecarTransport => {
    const t = new FakeTransport();
    this.configure(t);
    this.transports = [...this.transports, t];
    return t;
  };
}

/** Replies like the real sidecar for the methods the tests use. */
export function scriptedSidecar(m: RPCMessage): RPCMessage[] {
  if (m.id === undefined || m.method === undefined) return [];
  const ok = (r: JSONValue) => [response(m.id!, r)];
  switch (m.method) {
    case 'app.ping': return ok({ pong: true, protocol: 1, version: '0.0.0', pid: 42 });
    case 'app.shutdown':
    case 'talk.close': return ok({});
    case 'talk.open':
      return ok({
        kind: 'beatFormat', root: '/t', filmURL: 'file:///t/build/index.html',
        holds: [{ index: 1, at: 5, label: 'Title', backup: false, beat: 'line.title', chapter: 'line', auto: false }],
      });
    case 'talk.layout': return [errorResponse(m.id, { code: -32001, message: 'no talk is open' })];
    default: return [errorResponse(m.id, { code: -32601, message: `no such method: ${m.method}` })];
  }
}

/** Polls until `pred` holds (or fails after `timeoutMs`). */
export async function until(pred: () => boolean, timeoutMs = 5000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 5));
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
