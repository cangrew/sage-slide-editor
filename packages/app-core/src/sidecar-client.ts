// The app side of the sidecar connection (PLAN 2, 6.1; protocol in docs/rpc.md and
// packages/sidecar/src/protocol.ts). Port of SidecarClient.swift. `SidecarClient` owns one
// sidecar process at a time, frames requests as NDJSON, matches responses by id, surfaces
// notifications and termination as events, and can restart the process and re-open the talk
// after a crash. The process itself sits behind `SidecarTransport` (ProcessTransport in
// process-transport.ts; an in-memory fake in tests).

import type { z } from 'zod';
import { decode, DecodeError, type JSONValue } from './json.ts';
import { decodeMessage, encodeLine, errorResponse, notification, request, response, NDJSONFramer, type RPCError, type RPCMessage } from './rpc.ts';
import { ErrorCode, Method, schemas, type BuildResult, type LayoutResult, type OpenParams, type OpenResult, type PingResult } from './sidecar-protocol.ts';

export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
/** talk.build and talk.edit/talk.revert rebuild the film, which takes a while on a large talk. */
export const BUILD_TIMEOUT_MS = 120_000;
export const DEFAULT_STOP_GRACE_MS = 3_000;

export interface SidecarTermination {
  reason: 'exit' | 'uncaughtSignal';
  /** Exit code, or the signal number when `reason` is 'uncaughtSignal'. */
  status: number;
  /** True when the client asked for it (stop, restart). */
  expected: boolean;
}

export type SidecarErrorDetail =
  | { kind: 'notRunning' }
  | { kind: 'launchFailed'; reason: string }
  | { kind: 'terminated'; termination: SidecarTermination }
  | { kind: 'timeout'; method: string }
  | { kind: 'remote'; error: RPCError }
  | { kind: 'badResult'; method: string; detail: string }
  | { kind: 'cancelled' };

function describe(d: SidecarErrorDetail): string {
  switch (d.kind) {
    case 'notRunning': return 'The sidecar is not running.';
    case 'launchFailed': return `The sidecar could not be started: ${d.reason}`;
    case 'terminated': return `The sidecar stopped (${d.termination.reason === 'exit' ? 'exit' : 'signal'} ${d.termination.status}).`;
    case 'timeout': return `The sidecar did not answer ${d.method} in time.`;
    case 'remote': return d.error.message;
    case 'badResult': return `Unexpected result for ${d.method}: ${d.detail}`;
    case 'cancelled': return 'The request was cancelled.';
  }
}

export class SidecarError extends Error {
  readonly detail: SidecarErrorDetail;
  constructor(detail: SidecarErrorDetail) {
    super(describe(detail));
    this.name = 'SidecarError';
    this.detail = detail;
  }
  /** The remote RPC error, when the sidecar answered with one. */
  get rpcError(): RPCError | undefined {
    return this.detail.kind === 'remote' ? this.detail.error : undefined;
  }
}

export type SidecarEvent =
  /** A process (re)started; `generation` counts launches from 1. */
  | { type: 'started'; generation: number }
  | { type: 'notification'; method: string; params: JSONValue | undefined }
  | { type: 'terminated'; termination: SidecarTermination };

export type TransportEvent =
  | { type: 'data'; chunk: Uint8Array }
  /** Delivered once, after all `data` events (stdout EOF and process exit both seen). */
  | { type: 'closed'; termination: SidecarTermination };

/** A byte pipe to one sidecar instance. A new transport is created for every (re)start. */
export interface SidecarTransport {
  /** Launches; throws SidecarError launchFailed. Events arrive through `sink` until 'closed'. */
  start(sink: (e: TransportEvent) => void): void;
  /** Writes one encoded line; throws when the sidecar is gone. */
  send(line: string): void;
  /** Closes the sidecar's stdin; the sidecar exits on its own. */
  closeInput(): void;
  /** SIGTERM, or SIGKILL when `force`. */
  terminate(force: boolean): void;
}

/** Handles requests the sidecar sends to the app (approval sheet, app state, goto). */
export type RequestHandler = (method: string, params: JSONValue | undefined) => Promise<JSONValue>;

export interface RequestOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface SidecarClientOptions {
  transport: () => SidecarTransport;
  requestTimeoutMs?: number;
  /** Diagnostic text (undecodable lines, stray errors). Defaults to console.error. */
  log?: (text: string) => void;
}

interface Pending {
  method: string;
  resolve: (v: JSONValue) => void;
  reject: (e: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
  cleanup: () => void;
}

export class SidecarClient {
  private readonly makeTransport: () => SidecarTransport;
  private readonly requestTimeoutMs: number;
  private readonly log: (text: string) => void;
  private readonly listeners = new Set<(e: SidecarEvent) => void>();
  private requestHandler: RequestHandler | undefined;

  private transport: SidecarTransport | undefined;
  private generation = 0;
  private stopping = false;
  private framer = new NDJSONFramer();
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private terminationWaiters = new Set<(t: SidecarTermination | undefined) => void>();
  private lastTermination: SidecarTermination | undefined;
  private lastOpen: OpenParams | undefined;

  constructor(options: SidecarClientOptions) {
    this.makeTransport = options.transport;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.log = options.log ?? ((s) => console.error(s));
  }

  get isRunning(): boolean { return this.transport !== undefined; }
  get launches(): number { return this.generation; }

  /** Notifications, starts and terminations for the lifetime of the client (across restarts). */
  subscribe(listener: (e: SidecarEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setRequestHandler(handler: RequestHandler | undefined): void { this.requestHandler = handler; }

  /** Launches the sidecar. No-op when it is already running. */
  start(): void {
    if (this.transport) return;
    const t = this.makeTransport();
    const gen = this.generation + 1;
    t.start((e) => this.receive(e, gen));
    this.generation = gen;
    this.transport = t;
    this.stopping = false;
    this.framer = new NDJSONFramer();
    this.lastTermination = undefined;
    this.emit({ type: 'started', generation: gen });
  }

  /** Asks the sidecar to exit (app.shutdown, then stdin close, then SIGTERM, then SIGKILL). */
  async stop(graceMs = DEFAULT_STOP_GRACE_MS): Promise<void> {
    const t = this.transport;
    if (!t) return;
    this.stopping = true;
    await this.request(Method.shutdown, undefined, { timeoutMs: graceMs }).catch(() => undefined);
    t.closeInput();
    if ((await this.waitForTermination(graceMs)) === undefined) {
      t.terminate(false);
      if ((await this.waitForTermination(graceMs)) === undefined) t.terminate(true);
    }
    await this.waitForTermination(graceMs);
  }

  /** Stops the current sidecar (if any), launches a new one, and re-opens the last opened talk. */
  async restart(): Promise<OpenResult | undefined> {
    await this.stop();
    this.start();
    const last = this.lastOpen;
    return last ? this.call(Method.open, schemas.openResult, last) : undefined;
  }

  /** Kills the process without ceremony (tests, hung sidecar). */
  kill(): void { this.transport?.terminate(true); }

  /** Waits until the current process is gone. Resolves undefined on timeout. */
  waitForTermination(timeoutMs: number): Promise<SidecarTermination | undefined> {
    if (!this.transport) return Promise.resolve(this.lastTermination);
    return new Promise((resolve) => {
      const done = (t: SidecarTermination | undefined) => {
        clearTimeout(timer);
        this.terminationWaiters.delete(done);
        resolve(t);
      };
      const timer = setTimeout(() => done(undefined), timeoutMs);
      this.terminationWaiters.add(done);
    });
  }

  // Requests

  /** Sends a request and waits for its result. Remote errors reject with a 'remote' SidecarError. */
  request(method: string, params?: JSONValue, options: RequestOptions = {}): Promise<JSONValue> {
    const t = this.transport;
    if (!t) return Promise.reject(new SidecarError({ kind: 'notRunning' }));
    const { signal } = options;
    if (signal?.aborted) return Promise.reject(new SidecarError({ kind: 'cancelled' }));
    const id = this.nextId++;
    const line = encodeLine(request(id, method, params));
    return new Promise<JSONValue>((resolve, reject) => {
      const onAbort = () => this.fail(id, new SidecarError({ kind: 'cancelled' }));
      const timer = setTimeout(() => this.fail(id, new SidecarError({ kind: 'timeout', method })), options.timeoutMs ?? this.requestTimeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, { method, resolve, reject, timer, cleanup: () => signal?.removeEventListener('abort', onAbort) });
      try {
        t.send(line);
      } catch {
        this.fail(id, new SidecarError({ kind: 'notRunning' }));
      }
    });
  }

  /** Typed request: sends `params`, decodes the result with `schema`. */
  async call<R>(method: string, schema: z.ZodType<R>, params?: unknown, options?: RequestOptions): Promise<R> {
    const raw = await this.request(method, params as JSONValue | undefined, options);
    try {
      return decode(schema, raw, `${method} result`);
    } catch (e) {
      throw new SidecarError({ kind: 'badResult', method, detail: e instanceof DecodeError ? e.detail : String(e) });
    }
  }

  /** Sends a notification (no reply). */
  notify(method: string, params?: JSONValue): void {
    const t = this.transport;
    if (!t) throw new SidecarError({ kind: 'notRunning' });
    t.send(encodeLine(notification(method, params)));
  }

  // Typed methods

  ping(): Promise<PingResult> { return this.call(Method.ping, schemas.pingResult); }

  async open(path: string, watch = true): Promise<OpenResult> {
    const params: OpenParams = { path, watch };
    const result = await this.call(Method.open, schemas.openResult, params);
    this.lastOpen = params;
    return result;
  }

  async close(): Promise<void> {
    await this.call(Method.close, schemas.empty);
    this.lastOpen = undefined;
  }

  build(): Promise<BuildResult> { return this.call(Method.build, schemas.buildResult, undefined, { timeoutMs: BUILD_TIMEOUT_MS }); }

  layout(): Promise<LayoutResult> { return this.call(Method.layout, schemas.layoutResult); }

  async setWatching(enabled: boolean): Promise<boolean> {
    return (await this.call(Method.watch, schemas.watchResult, { enabled })).watching;
  }

  // Incoming

  private emit(e: SidecarEvent): void {
    for (const l of [...this.listeners]) l(e);
  }

  private receive(event: TransportEvent, gen: number): void {
    if (gen !== this.generation) return; // a previous process's tail after a restart
    if (event.type === 'data') {
      for (const line of this.framer.feed(event.chunk)) this.handleLine(line);
      return;
    }
    const term: SidecarTermination = { ...event.termination, expected: this.stopping };
    this.transport = undefined;
    this.lastTermination = term;
    for (const id of [...this.pending.keys()]) this.fail(id, new SidecarError({ kind: 'terminated', termination: term }));
    for (const w of [...this.terminationWaiters]) w(term);
    this.emit({ type: 'terminated', termination: term });
  }

  private handleLine(line: Uint8Array): void {
    let msg: RPCMessage;
    try {
      msg = decodeMessage(line);
    } catch {
      this.log(`[SidecarClient] undecodable line: ${new TextDecoder().decode(line.slice(0, 200))}`);
      return;
    }
    if (msg.method !== undefined) {
      if (msg.id !== undefined) this.handleIncomingRequest(msg.id, msg.method, msg.params);
      else this.emit({ type: 'notification', method: msg.method, params: msg.params });
      return;
    }
    const entry = msg.id !== undefined ? this.pending.get(msg.id) : undefined;
    if (msg.id === undefined || !entry) {
      if (msg.error) this.log(`[SidecarClient] sidecar error without request: ${msg.error.code} ${msg.error.message}`);
      return;
    }
    this.settle(msg.id, entry);
    if (msg.error) entry.reject(new SidecarError({ kind: 'remote', error: msg.error }));
    else entry.resolve(msg.result ?? {});
  }

  private handleIncomingRequest(id: number, method: string, params: JSONValue | undefined): void {
    const handler = this.requestHandler;
    const reply = async (): Promise<RPCMessage> => {
      if (!handler) return errorResponse(id, { code: ErrorCode.methodNotFound, message: `the app does not handle ${method}` });
      try {
        return response(id, await handler(method, params));
      } catch (e) {
        const rpc = e instanceof SidecarError ? e.rpcError : undefined;
        return errorResponse(id, rpc ?? { code: ErrorCode.internalError, message: String(e) });
      }
    };
    void reply().then((m) => this.sendReply(m));
  }

  private sendReply(msg: RPCMessage): void {
    try {
      this.transport?.send(encodeLine(msg));
    } catch {
      // The sidecar went away while the app was answering; nothing to reply to.
    }
  }

  private settle(id: number, entry: Pending): void {
    this.pending.delete(id);
    clearTimeout(entry.timer);
    entry.cleanup();
  }

  private fail(id: number, error: unknown): void {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.settle(id, entry);
    entry.reject(error);
  }
}

/** An RPC error a request handler throws to answer the sidecar with that error. */
export function rpcFault(code: number, message: string, data?: JSONValue): SidecarError {
  return new SidecarError({ kind: 'remote', error: data === undefined ? { code, message } : { code, message, data } });
}
