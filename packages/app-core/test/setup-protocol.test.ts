// tests/rpc/setup/*.json, the same files packages/sidecar/test/setup.test.ts checks: each payload
// must round-trip through RPCMessage and through its typed schema.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import type { JSONValue } from '../src/json.ts';
import { decodeMessage, encodeLine } from '../src/rpc.ts';
import { SidecarClient } from '../src/sidecar-client.ts';
import * as S from '../src/setup-protocol.ts';
import { FakeTransport } from './support/fake-transport.ts';
import { fixtureNames, fixtureText, parseFixtureName, rpcDir } from './support/fixtures.ts';

const dir = join(rpcDir, 'setup');
const names = fixtureNames(dir);

function roundTrip(value: JSONValue | undefined, schema: z.ZodType) {
  expect(value).toBeDefined();
  expect(schema.parse(value)).toStrictEqual(value);
}

describe('setup fixtures', () => {
  it('are present', () => {
    expect(names.length).toBeGreaterThanOrEqual(8);
  });

  it.each(names)('%s round-trips through RPCMessage', (name) => {
    const raw = fixtureText(name, dir);
    expect(JSON.parse(encodeLine(decodeMessage(raw)))).toStrictEqual(JSON.parse(raw));
  });

  it.each(names)('%s payload round-trips through its typed schema', (name) => {
    const message = decodeMessage(fixtureText(name, dir));
    const { method, kind } = parseFixtureName(name)!;
    switch (`${kind} ${method}`) {
      case `request ${S.Method.check}`: if (message.params !== undefined) roundTrip(message.params, S.checkParamsSchema); return;
      case `request ${S.Method.installBrowser}`: expect(message.params, `${method} takes no params`).toBeUndefined(); return;
      case `response ${S.Method.check}`: return roundTrip(message.result, S.checkResultSchema);
      case `response ${S.Method.installBrowser}`: return roundTrip(message.result, S.installResultSchema);
      case `notification ${S.Notification.progress}`: return roundTrip(message.params, S.progressParamsSchema);
      default: throw new Error(`no typed schema for ${kind} ${method}`);
    }
  });

  it('cover every method and notification', () => {
    const parsed = names.map(parseFixtureName).filter((p) => p !== undefined);
    const has = (method: string, kind: string) => parsed.some((p) => p.method === method && p.kind === kind);
    for (const m of [S.Method.check, S.Method.installBrowser]) {
      expect(has(m, 'request'), `${m} request fixture`).toBe(true);
      expect(has(m, 'response'), `${m} response fixture`).toBe(true);
    }
    expect(has(S.Notification.progress, 'notification')).toBe(true);
  });
});

describe('setup client calls', () => {
  it('setupCheck sends auth and installBrowser sends no params', async () => {
    const f = new FakeTransport();
    let fixture = '';
    f.onRequest = (req) => [{ ...decodeMessage(fixtureText(fixture, dir)), id: req.id! }];
    const client = new SidecarClient({ transport: () => f });
    client.start();
    fixture = 'setup.check.response.json';
    const r = await S.setupCheck(client, true);
    expect(r.browser.canInstall).toBeTypeOf('boolean');
    expect(f.sent.at(-1)).toMatchObject({ method: 'setup.check', params: { auth: true } });
    fixture = 'setup.installBrowser.response.json';
    expect((await S.installBrowser(client)).ok).toBe(true);
    expect(f.sent.at(-1)?.method).toBe('setup.installBrowser');
    expect(f.sent.at(-1)?.params).toBeUndefined();
  });

  it('progressParams defaults the task to browser', () => {
    expect(S.progressParams(0.5, 'half')).toStrictEqual({ task: 'browser', fraction: 0.5, message: 'half' });
  });
});
