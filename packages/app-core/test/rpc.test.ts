import { describe, expect, it } from 'vitest';
import { NDJSONFramer, decodeMessage, encodeLine, isResponse, notification, request } from '../src/rpc.ts';

const text = (b: Uint8Array) => new TextDecoder().decode(b);
const bytes = (s: string) => new TextEncoder().encode(s);

describe('NDJSONFramer', () => {
  it('splits complete lines', () => {
    const f = new NDJSONFramer();
    expect(f.feed(bytes('{"a":1}\n{"b":2}\n')).map(text)).toEqual(['{"a":1}', '{"b":2}']);
  });

  it('buffers partial lines across chunks', () => {
    const f = new NDJSONFramer();
    expect(f.feed(bytes('{"a":'))).toEqual([]);
    expect(f.feed(bytes('1}\r\n')).map(text)).toEqual(['{"a":1}']);
  });

  it('keeps UTF-8 split across chunks intact', () => {
    const f = new NDJSONFramer();
    const all = bytes('{"s":"é·"}\n');
    const cut = 7; // inside the two-byte é
    expect(f.feed(all.slice(0, cut))).toEqual([]);
    expect(text(f.feed(all.slice(cut))[0]!)).toBe('{"s":"é·"}');
  });

  it('skips blank lines', () => {
    expect(new NDJSONFramer().feed(bytes('\n\n'))).toEqual([]);
  });

  it('accepts strings as well as bytes', () => {
    expect(new NDJSONFramer().feed('{"a":1}\n').map(text)).toEqual(['{"a":1}']);
  });
});

describe('RPCMessage', () => {
  it('request round trips', () => {
    const m = request(7, 'talk.open', { path: '/x' });
    const line = encodeLine(m);
    expect(line.endsWith('\n')).toBe(true);
    const back = decodeMessage(line.slice(0, -1));
    expect(back).toStrictEqual(m);
    expect(isResponse(back)).toBe(false);
  });

  it('decodes an error response', () => {
    const m = decodeMessage('{"jsonrpc":"2.0","id":3,"error":{"code":-32601,"message":"no such method"}}');
    expect(isResponse(m)).toBe(true);
    expect(m.error).toStrictEqual({ code: -32601, message: 'no such method' });
  });

  it('keeps JSON values (bool vs number, null)', () => {
    const m = decodeMessage('{"jsonrpc":"2.0","method":"x","params":[true, 1, "s", null, {"k": [false]}]}');
    expect(m.params).toStrictEqual([true, 1, 's', null, { k: [false] }]);
  });

  it('encodes with sorted keys and unescaped slashes, one line', () => {
    const line = encodeLine(notification('talk.changed', { source: 'app', paths: ['a/b\nc'] }));
    expect(line).toBe('{"jsonrpc":"2.0","method":"talk.changed","params":{"paths":["a/b\\nc"],"source":"app"}}\n');
  });

  it('keeps id null on an error whose request id could not be read', () => {
    const line = encodeLine({ jsonrpc: '2.0', error: { code: -32700, message: 'parse error' } });
    expect(line).toContain('"id":null');
    expect(encodeLine(notification('x'))).not.toContain('"id"');
  });

  it('rejects lines that are not JSON-RPC messages', () => {
    expect(() => decodeMessage('not json')).toThrow();
    expect(() => decodeMessage('[1]')).toThrow();
    expect(() => decodeMessage('{"jsonrpc":"2.0","id":"x"}')).toThrow();
    expect(() => decodeMessage('{"jsonrpc":"2.0","id":1,"error":{"code":"x"}}')).toThrow();
  });
});
