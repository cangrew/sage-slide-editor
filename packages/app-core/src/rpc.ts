// JSON-RPC 2.0 messages exchanged with the Node sidecar as newline-delimited JSON over stdio.
// The schema is shared with packages/sidecar via fixtures in tests/rpc (PLAN 12.5).
// Port of apps/mac/Sources/SageTalkCore/RPC.swift.

import { z } from 'zod';
import { DecodeError, jsonValue, stableStringify, type JSONValue } from './json.ts';

export interface RPCError {
  code: number;
  message: string;
  data?: JSONValue;
}

/**
 * One line on the wire. A request has `id` and `method`; a notification has `method` only;
 * a response has `id` and either `result` or `error`. As in the Swift Codable struct, a JSON
 * null in an optional member reads as absent.
 */
export interface RPCMessage {
  jsonrpc: '2.0';
  id?: number;
  method?: string;
  params?: JSONValue;
  result?: JSONValue;
  error?: RPCError;
}

export const rpcErrorSchema: z.ZodType<RPCError> = z.object({
  code: z.number().int(),
  message: z.string(),
  data: jsonValue.optional(),
}) as z.ZodType<RPCError>;

const messageSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.number().int().nullish(),
  method: z.string().nullish(),
  params: jsonValue.optional(),
  result: jsonValue.optional(),
  error: rpcErrorSchema.nullish(),
});

export function request(id: number, method: string, params?: JSONValue): RPCMessage {
  return params === undefined ? { jsonrpc: '2.0', id, method } : { jsonrpc: '2.0', id, method, params };
}

export function notification(method: string, params?: JSONValue): RPCMessage {
  return params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params };
}

export function response(id: number, result: JSONValue): RPCMessage {
  return { jsonrpc: '2.0', id, result };
}

export function errorResponse(id: number | undefined, error: RPCError): RPCMessage {
  return id === undefined ? { jsonrpc: '2.0', error } : { jsonrpc: '2.0', id, error };
}

export const isResponse = (m: RPCMessage): boolean => m.id !== undefined && m.method === undefined;

/** Reads one message from a parsed JSON value. */
export function messageFrom(value: unknown): RPCMessage {
  const r = messageSchema.safeParse(value);
  if (!r.success) throw new DecodeError('RPC message', z.prettifyError(r.error));
  const { id, method, params, result, error } = r.data;
  return {
    jsonrpc: '2.0',
    ...(id != null ? { id } : {}),
    ...(method != null ? { method } : {}),
    ...(params != null ? { params } : {}),
    ...(result != null ? { result } : {}),
    ...(error != null ? { error } : {}),
  };
}

/** Reads one message from a line of text (or its UTF-8 bytes). */
export function decodeMessage(line: string | Uint8Array): RPCMessage {
  const s = typeof line === 'string' ? line : new TextDecoder().decode(line);
  let parsed: unknown;
  try {
    parsed = JSON.parse(s);
  } catch (e) {
    throw new DecodeError('RPC message', e instanceof Error ? e.message : String(e));
  }
  return messageFrom(parsed);
}

/**
 * The wire form of a message: sorted keys, slashes unescaped, terminated by '\n'. An error
 * response whose request id could not be read (parse error, invalid request) keeps the
 * `"id": null` JSON-RPC requires.
 */
export function encodeLine(m: RPCMessage): string {
  const out: Record<string, unknown> = { jsonrpc: m.jsonrpc };
  if (m.id !== undefined) out['id'] = m.id;
  else if (m.error !== undefined && m.method === undefined) out['id'] = null;
  if (m.method !== undefined) out['method'] = m.method;
  if (m.params !== undefined) out['params'] = m.params;
  if (m.result !== undefined) out['result'] = m.result;
  if (m.error !== undefined) out['error'] = m.error;
  return stableStringify(out) + '\n';
}

const NL = 0x0a;
const CR = 0x0d;

/**
 * Splits a byte stream into complete NDJSON lines, tolerating chunks that end mid-line and
 * multi-byte UTF-8 sequences split across chunks (lines are cut on bytes, decoded whole).
 */
export class NDJSONFramer {
  private buffer: Uint8Array = new Uint8Array(0);

  feed(chunk: Uint8Array | string): Uint8Array[] {
    const add = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk;
    const joined = new Uint8Array(this.buffer.length + add.length);
    joined.set(this.buffer, 0);
    joined.set(add, this.buffer.length);
    const lines: Uint8Array[] = [];
    let start = 0;
    for (let nl = joined.indexOf(NL, start); nl !== -1; nl = joined.indexOf(NL, start)) {
      const end = nl > start && joined[nl - 1] === CR ? nl - 1 : nl;
      if (end > start) lines.push(joined.slice(start, end));
      start = nl + 1;
    }
    this.buffer = joined.slice(start);
    return lines;
  }
}
