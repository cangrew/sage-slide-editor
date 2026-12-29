// tests/rpc/publish/*.json, the same files packages/sidecar/test/publish-protocol.test.ts checks:
// each payload must round-trip through RPCMessage and through its typed schema.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import type { JSONValue } from '../src/json.ts';
import * as P from '../src/publish-protocol.ts';
import { decodeMessage, encodeLine } from '../src/rpc.ts';
import { SidecarClient } from '../src/sidecar-client.ts';
import { FakeTransport } from './support/fake-transport.ts';
import { fixtureNames, fixtureText, parseFixtureName, rpcDir } from './support/fixtures.ts';

const dir = join(rpcDir, 'publish');
const names = fixtureNames(dir);

function roundTrip(value: JSONValue | undefined, schema: z.ZodType) {
  expect(value).toBeDefined();
  expect(schema.parse(value)).toStrictEqual(value);
}

describe('publish fixtures', () => {
  it('are present', () => {
    expect(names.length).toBeGreaterThanOrEqual(20);
  });

  it.each(names)('%s round-trips through RPCMessage', (name) => {
    const raw = fixtureText(name, dir);
    const message = decodeMessage(raw);
    expect(JSON.parse(encodeLine(message))).toStrictEqual(JSON.parse(raw));
  });

  it.each(names)('%s payload round-trips through its typed schema', (name) => {
    const message = decodeMessage(fixtureText(name, dir));
    const { method, kind } = parseFixtureName(name)!;
    const key = `${kind} ${method}`;
    switch (key) {
      case `request ${P.Method.publish}`: if (message.params !== undefined) roundTrip(message.params, P.publishParamsSchema); return;
      case `request ${P.Method.export}`: return roundTrip(message.params, P.exportParamsSchema);
      case `request ${P.Method.stage}`: return roundTrip(message.params, P.stageParamsSchema);
      case `request ${P.Method.commit}`: return roundTrip(message.params, P.commitParamsSchema);
      case `request ${P.Method.qr}`: return roundTrip(message.params, P.qrParamsSchema);
      case `response ${P.Method.qr}`: return roundTrip(message.result, P.qrResultSchema);
      case `response ${P.Method.publish}`: return roundTrip(message.result, P.publishResultSchema);
      case `response ${P.Method.export}`: return roundTrip(message.result, P.exportResultSchema);
      case `response ${P.Method.stage}`: return roundTrip(message.result, P.stageResultSchema);
      case `response ${P.Method.commit}`: return roundTrip(message.result, P.commitResultSchema);
      case `notification ${P.Notification.exportProgress}`: return roundTrip(message.params, P.exportProgressSchema);
      default:
        if (kind === 'error') {
          expect(message.error, `${name} is not an error`).toBeDefined();
          expect(P.ALL_ERROR_CODES, `${name}: code ${message.error!.code}`).toContain(message.error!.code);
          return;
        }
        throw new Error(`no typed schema for ${key}`);
    }
  });

  it('cover every method, notification and error code', () => {
    const parsed = names.map(parseFixtureName).filter((p) => p !== undefined);
    const has = (method: string, kind: string) => parsed.some((p) => p.method === method && p.kind === kind);
    for (const m of P.ALL_METHODS) {
      expect(has(m, 'request'), `${m} request fixture`).toBe(true);
      expect(has(m, 'response'), `${m} response fixture`).toBe(true);
    }
    expect(has(P.Notification.exportProgress, 'notification')).toBe(true);
    const codes = names.filter((n) => n.startsWith('error.')).map((n) => decodeMessage(fixtureText(n, dir)).error!.code);
    expect([...new Set(codes)].sort()).toStrictEqual([...P.ALL_ERROR_CODES].sort());
  });
});

describe('publish protocol types', () => {
  it('hold selection encodes as the wire does', () => {
    expect(P.exportParamsSchema.parse({ kind: 'pdf', holds: 'all' })).toStrictEqual({ kind: 'pdf', holds: 'all' });
    const some = { kind: 'png', holds: [1, 3], around: 0.5 };
    expect(P.exportParamsSchema.parse(some)).toStrictEqual(some);
    expect(JSON.stringify(P.exportParamsSchema.parse({ kind: 'pdf' }))).toBe('{"kind":"pdf"}');
    expect(() => P.exportParamsSchema.parse({ kind: 'pdf', holds: 'some' })).toThrow();
    expect(() => P.exportParamsSchema.parse({ kind: 'jpg' })).toThrow();
  });

  it('names sites and lists the files a commit would include', () => {
    expect(P.SITES.map(P.siteTitle)).toStrictEqual(['Personal site', 'Lab site']);
    expect(P.EXPORT_KINDS).toStrictEqual(['png', 'pdf']);
    const r = P.stageResultSchema.parse({
      site: 'lab', repo: '/r', url: '/talks/x.html', diff: '', notes: [],
      files: [{ path: 'a', status: 'added' }, { path: 'b', status: 'unchanged' }, { path: 'c', status: 'modified' }],
    });
    expect(P.changedFiles(r)).toStrictEqual(['a', 'c']);
  });
});

describe('publish client calls', () => {
  it('send each method with its params and decode the results', async () => {
    const f = new FakeTransport();
    let fixture = '';
    f.onRequest = (req) => [{ ...decodeMessage(fixtureText(fixture, dir)), id: req.id! }];
    const client = new SidecarClient({ transport: () => f });
    client.start();
    const svc = P.sidecarPublishService(client);
    const cases: [string, () => Promise<unknown>, string][] = [
      ['talk.publish', () => svc.publish({ slug: 'x' }), 'talk.publish.response.json'],
      ['talk.export', () => svc.export({ kind: 'pdf' }), 'talk.export.response.pdf.json'],
      ['site.stage', () => svc.stage({ site: 'personal', repo: '/r', slug: 'x' }), 'site.stage.response.json'],
      ['site.commit', () => svc.commit({ repo: '/r', paths: ['a'], message: 'm' }), 'site.commit.response.json'],
      ['talk.qr', () => svc.qrCodes({ paper: 'https://x.org/p' }), 'talk.qr.response.json'],
    ];
    for (const [method, run, name] of cases) {
      fixture = name;
      await expect(run()).resolves.toBeDefined();
      expect(f.sent.at(-1)?.method).toBe(method);
    }
  });
});
