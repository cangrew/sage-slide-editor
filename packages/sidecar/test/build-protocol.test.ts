// Contract tests for the build section of the protocol: every fixture in tests/rpc/build is a
// valid message of the kind and method its name says. app-core's build-protocol test parses the same files.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASSET_MAX_BYTES, BUILD_METHOD_NAMES, METHOD_NAMES, buildParamCheckers, buildResultCheckers, classify, type BuildMethodName,
} from '../src/protocol.ts';
import { RPC_FIXTURES } from './helpers.ts';

function parseFixtureName(file: string) {
  const tokens = path.basename(file, '.json').split('.');
  const k = tokens.findIndex((t) => ['request', 'response', 'notification', 'error'].includes(t));
  return { method: tokens.slice(0, k).join('.'), kind: tokens[k] };
}

const DIR = path.join(RPC_FIXTURES, 'build');
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
const load = (f: string): unknown => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));

describe('tests/rpc/build fixtures', () => {
  it.each(files)('%s', (f) => {
    const { method, kind } = parseFixtureName(f);
    const c = classify(load(f));
    expect(c.type, `${f} envelope`).toBe(kind);
    if (c.type === 'request') {
      expect(c.msg.method).toBe(method);
      expect(buildParamCheckers[method as BuildMethodName](c.msg.params)).toEqual([]);
    } else if (c.type === 'response') {
      expect(buildResultCheckers[method as BuildMethodName](c.msg.result)).toEqual([]);
    } else throw new Error(`${f}: ${c.type}`);
  });

  it('cover every build method, none of them in METHOD_NAMES', () => {
    const seen = files.map(parseFixtureName);
    for (const m of BUILD_METHOD_NAMES) {
      expect(seen, `${m} request`).toContainEqual({ method: m, kind: 'request' });
      expect(seen, `${m} response`).toContainEqual({ method: m, kind: 'response' });
      expect(METHOD_NAMES as readonly string[]).not.toContain(m);
    }
  });
});

describe('build validators reject drift', () => {
  it('bad params', () => {
    expect(buildParamCheckers['talk.element']({})).toEqual(["params: missing 'id'", 'params.id: expected an element id']);
    expect(buildParamCheckers['talk.element']({ id: '#c5-eye' })).toEqual(['params.id: expected an element id']);
    expect(buildParamCheckers['assets.add']({ name: 'img/sage.png', data: 'iVBORw0K' })).toEqual(["params.name: expected a file name without '/'"]);
    expect(buildParamCheckers['assets.add']({ name: '../sage.png', data: 'iVBORw0K' })).toEqual(["params.name: expected a file name without '/'"]);
    expect(buildParamCheckers['assets.add']({ name: 'sage.png', data: 'iVBORw0K', path: '/etc/passwd' })).toEqual(["params: unexpected 'path'"]);
    expect(buildParamCheckers['assets.add']({ name: 'sage.png', data: 'not base64!' })).toEqual(['params.data: expected base64 of at most 20 MB']);
    expect(buildParamCheckers['assets.add']({ name: 'sage.png', data: 'iVBORw0' })).toEqual(['params.data: expected base64 of at most 20 MB']);
  });
  it('large base64 is checked without overflowing, up to the 20 MB cap', () => {
    expect(buildParamCheckers['assets.add']({ name: 'sage.png', data: 'A'.repeat(6_000_000) })).toEqual([]);
    // 20971520 bytes is 6990506 full groups plus 2 bytes, so it ends in one '='.
    const chars = Math.ceil(ASSET_MAX_BYTES / 3) * 4;
    expect(buildParamCheckers['assets.add']({ name: 'sage.png', data: `${'A'.repeat(chars - 1)}=` })).toEqual([]);
    expect(buildParamCheckers['assets.add']({ name: 'sage.png', data: 'A'.repeat(chars) }))
      .toEqual(['params.data: expected base64 of at most 20 MB']);
    expect(buildParamCheckers['assets.add']({ name: 'sage.png', data: 'A'.repeat(chars + 4) }))
      .toEqual(['params.data: expected base64 of at most 20 MB']);
  });
  it('bad results', () => {
    const el = (load('talk.element.response.json') as { result: Record<string, unknown> }).result;
    expect(buildResultCheckers['talk.element']({ ...el, made: 'human' })).toEqual(["result.made: expected 'app', 'claude' or null"]);
    expect(buildResultCheckers['talk.element']({ ...el, builds: [{ beat: 'tools.rr', index: -1, step: {} }] }))
      .toEqual(['result.builds[0].index: expected an index', 'result.builds[0].step.sel: expected a string']);
    const add = (load('assets.add.response.json') as { result: Record<string, unknown> }).result;
    const { width: _w, ...noWidth } = add;
    expect(buildResultCheckers['assets.add'](noWidth)).toEqual(["result: missing 'width'", 'result.width: expected a positive number']);
    expect(buildResultCheckers['assets.add']({ ...add, path: 'assets/../x.png' })).toEqual(['result.path: expected assets/<file>']);
  });
  it('connect: accepts the fixture, holds ids to the path and its heads, refuses a bad intent', () => {
    const r = (load('talk.compose.response.connect.json') as { result: { op: { args: { ops: unknown[] } }; ids: string[] } }).result;
    expect(buildResultCheckers['talk.compose'](r)).toEqual([]);
    expect(buildResultCheckers['talk.compose']({ ...r, ids: ['c4-x-wires', ...r.ids] })).toEqual(['result.ids: expected the ids of the new elements']);
    expect(buildResultCheckers['talk.compose']({ ...r, ids: r.ids.slice(0, 1) })).toEqual(['result.ids: expected the ids of the new elements']);
    const p = (load('talk.compose.request.connect.json') as { params: Record<string, unknown> }).params;
    const { from: _f, to: _t, anchors: _a, ...free } = p;
    expect(buildParamCheckers['talk.compose']({ ...free, anchors: {} })).toEqual(['params: a connector needs from or to']);
    expect(buildParamCheckers['talk.compose']({ ...p, heads: ['to', 'to'] })).toEqual(['params.heads: expected distinct ends, from or to']);
    expect(buildParamCheckers['talk.compose']({ ...p, anchors: { from: 'auto', to: 'auto', via: 'x' } })).toEqual(["params.anchors: unexpected 'via'"]);
    expect(buildParamCheckers['talk.compose']({ ...p, to: 'a b' })).toEqual(['params.to: expected an element id']);
  });
});
