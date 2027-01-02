// tests/rpc/build/*.json, the same files packages/sidecar/test/build-protocol.test.ts checks:
// each payload must parse through its typed schema unchanged.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as B from '../src/build-protocol.ts';
import { decodeMessage } from '../src/rpc.ts';
import { SidecarClient } from '../src/sidecar-client.ts';
import { FakeTransport } from './support/fake-transport.ts';
import { fixtureNames, fixtureText, parseFixtureName, rpcDir } from './support/fixtures.ts';

const dir = join(rpcDir, 'build');
const names = fixtureNames(dir);
const message = (name: string) => decodeMessage(fixtureText(name, dir));

const schemas: Record<string, { request: z.ZodType; response: z.ZodType }> = {
  [B.Method.element]: { request: B.elementParamsSchema, response: B.elementResultSchema },
  [B.Method.addAsset]: { request: B.assetsAddParamsSchema, response: B.assetsAddResultSchema },
  [B.Method.compose]: { request: B.composeParamsSchema, response: z.union([B.composeResultSchema, B.composeDeleteResultSchema]) },
};

describe('build fixtures', () => {
  it('cover every method', () => {
    const parsed = names.map(parseFixtureName);
    for (const m of B.ALL_METHODS) {
      expect(parsed.some((p) => p?.method === m && p.kind === 'request'), `${m} request`).toBe(true);
      expect(parsed.some((p) => p?.method === m && p.kind === 'response'), `${m} response`).toBe(true);
    }
  });

  it.each(names)('parses %s', (name) => {
    const m = message(name);
    const { method, kind } = parseFixtureName(name)!;
    const value = kind === 'request' ? m.params : m.result;
    const schema = schemas[method]?.[kind as 'request' | 'response'];
    expect(schema, `no schema for ${kind} ${method}`).toBeDefined();
    expect(schema!.parse(value)).toStrictEqual(value);
  });

  it('rejects a missing width', () => {
    const { width: _, ...rest } = message('assets.add.response.json').result as Record<string, unknown>;
    expect(() => B.assetsAddResultSchema.parse(rest)).toThrow();
  });

  it('refuses delete params and refs the sidecar refuses', () => {
    expect(B.composeParamsSchema.safeParse({ intent: 'delete', ids: ['c5-eye', 'tin>div.issue'] }).success).toBe(true);
    expect(B.composeParamsSchema.safeParse({ intent: 'delete', ids: ['#c5-eye'] }).success).toBe(false);
    const result = (range: number[]) => ({ op: { op: 'deleteElement', args: { id: 'a>div' } }, jsRefs: [{ beat: 'a.b', file: 'f.js', range, method: 'in', sel: null }] });
    expect(B.composeDeleteResultSchema.safeParse(result([1, 5])).success).toBe(true);
    for (const range of [[5, 1], [0.5, 2], [-1, 2]]) expect(B.composeDeleteResultSchema.safeParse(result(range)).success, String(range)).toBe(false);
  });

  it('refuses compose params the sidecar refuses', () => {
    const insert = { intent: 'insert', kind: 'box', beat: 'a.b' } as const;
    for (const bad of [{ from: { x: 0, y: 0 } }, { src: 'assets/x.png' }, { root: 'a b' }, { extra: 1 }]) {
      expect(B.composeParamsSchema.safeParse({ ...insert, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
    expect(B.composeParamsSchema.safeParse({ ...insert, kind: 'image' }).success).toBe(false);
    expect(B.composeParamsSchema.parse({ ...insert, kind: 'image', src: 'assets/x.png' })).toEqual({ ...insert, kind: 'image', src: 'assets/x.png' });
  });

  it('holds a duplicate to the sidecar html cap and the result ids to the created ids', () => {
    const dup = { intent: 'duplicate', root: 'c5' } as const;
    expect(B.composeParamsSchema.safeParse({ ...dup, html: '<div></div>' }).success).toBe(true);
    expect(B.composeParamsSchema.safeParse({ ...dup, html: 'x'.repeat(300 * 1024) }).success).toBe(false);
    const paste = { op: 'pasteElement', args: { id: 'A', root: 'c5', html: '<div></div>', dx: 0, dy: 0 } };
    const result = (ids: string[]) => ({ op: { op: 'batch', args: { title: 'Paste', ops: [paste] } }, ids });
    expect(B.composeResultSchema.safeParse(result(['A'])).success).toBe(true);
    expect(B.composeResultSchema.safeParse(result(['B'])).success).toBe(false);
  });

  it('holds a connect to at least one attached end and its ids to the path and heads, not the layer', () => {
    const p = message('talk.compose.request.connect.json').params as Record<string, unknown>;
    const { from: _f, to: _t, ...free } = p;
    expect(B.composeParamsSchema.safeParse(p).success).toBe(true);
    expect(B.composeParamsSchema.safeParse({ ...free, anchors: {} }).success).toBe(false);
    expect(B.composeParamsSchema.safeParse({ ...p, heads: ['to', 'to'] }).success).toBe(false);
    const r = message('talk.compose.response.connect.json').result as { ids: string[] };
    expect(B.composeResultSchema.safeParse({ ...r, ids: ['c4-x-wires', ...r.ids] }).success).toBe(false);
  });
});

describe('build client calls', () => {
  it('send each method with its params and decode the results', async () => {
    const f = new FakeTransport();
    let fixture = '';
    f.onRequest = (req) => [{ ...message(fixture), id: req.id! }];
    const client = new SidecarClient({ transport: () => f });
    client.start();

    fixture = 'talk.element.response.json';
    const el = await B.element(client, 'c5-eye');
    expect(f.sent.at(-1)).toMatchObject({ method: 'talk.element', params: { id: 'c5-eye' } });
    expect(el.builds[0]?.step.sel).toBe('#c5-eye');

    fixture = 'assets.add.response.json';
    const added = await B.addAsset(client, { name: 'logo.png', data: 'AAAA' });
    expect(f.sent.at(-1)).toMatchObject({ method: 'assets.add', params: { name: 'logo.png', data: 'AAAA' } });
    expect(added).toStrictEqual({ path: 'assets/sage-logo-5c1e2f0a.png', width: 1, height: 1, existed: false });

    fixture = 'talk.compose.response.json';
    const composed = await B.compose(client, { intent: 'insert', kind: 'text', beat: 'tools.d4c' });
    expect(f.sent.at(-1)).toMatchObject({ method: 'talk.compose', params: { intent: 'insert', beat: 'tools.d4c' } });
    expect(composed.ids).toEqual(['c5-x-text-3a7f']);

    fixture = 'talk.compose.response.delete.json';
    const deleted = await B.compose(client, { intent: 'delete', ids: ['c5-eye'] });
    expect(f.sent.at(-1)).toMatchObject({ method: 'talk.compose', params: { intent: 'delete', ids: ['c5-eye'] } });
    expect(deleted.op.op).toBe('batch');
    expect(deleted.jsRefs.length).toBeGreaterThan(0);
  });
});
