// tests/rpc/claude/*.json, the same files packages/sidecar/test/claude-protocol.test.ts checks
// (port of ClaudeProtocolTests.swift): each payload must round-trip through RPCMessage and
// through its typed schema. Plus the sidecar-to-app routing for app.ask, app.state and app.goto
// (Swift: TalkWindowModel.answerAppRequest).
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  AppRequest, ClaudeMethod, ClaudeNotification, EFFORTS, MODELS, STANDARD_MODEL, claudeInterrupt, claudeReset, claudeSend,
  createAppRequestHandler, effortLabel, modelDetail, modelLabel, schemas as C, type AppRequestTarget,
} from '../src/claude-protocol.ts';
import { schemas as P } from '../src/sidecar-protocol.ts';
import type { JSONValue } from '../src/json.ts';
import { decodeMessage, encodeLine, errorResponse, request as rpcRequest, response } from '../src/rpc.ts';
import { SidecarClient } from '../src/sidecar-client.ts';
import { FakeFactory, until } from './support/fake-transport.ts';
import { fixtureNames, fixtureText, parseFixtureName, rpcDir } from './support/fixtures.ts';

const dir = join(rpcDir, 'claude');
const names = fixtureNames(dir);

function roundTrip(value: JSONValue | undefined, schema: z.ZodType) {
  expect(value).toBeDefined();
  expect(schema.parse(value)).toStrictEqual(value);
}

function checkParams(method: string, params: JSONValue | undefined) {
  switch (method) {
    case ClaudeMethod.send: return roundTrip(params, C.sendParams);
    case AppRequest.ask: return roundTrip(params, C.askParams);
    case AppRequest.goto: return roundTrip(params, C.gotoParams);
    default: expect(params === undefined || JSON.stringify(params) === '{}', `${method} takes no params`).toBe(true);
  }
}

function checkResult(method: string, result: JSONValue | undefined) {
  const schema = {
    [ClaudeMethod.send]: C.sendResult,
    [ClaudeMethod.interrupt]: C.interruptResult,
    [ClaudeMethod.reset]: P.empty,
    [AppRequest.ask]: C.askResult,
    [AppRequest.state]: C.stateResult,
    [AppRequest.goto]: C.gotoResult,
  }[method];
  expect(schema, `no typed schema for ${method} result`).toBeDefined();
  roundTrip(result, schema!);
}

function checkNotification(method: string, params: JSONValue | undefined) {
  switch (method) {
    case ClaudeNotification.status: return roundTrip(params, C.statusParams);
    case ClaudeNotification.delta: return roundTrip(params, C.deltaParams);
    case ClaudeNotification.tool: return roundTrip(params, C.toolParams);
    case ClaudeNotification.result: return roundTrip(params, C.resultParams);
    case ClaudeNotification.turn: return roundTrip(params, C.turnParams);
    default: throw new Error(`no typed schema for notification ${method}`);
  }
}

describe('claude fixtures', () => {
  it('are present', () => {
    expect(names.length).toBeGreaterThanOrEqual(20);
  });

  it.each(names)('%s round-trips through RPCMessage', (name) => {
    const raw = fixtureText(name, dir);
    const message = decodeMessage(raw);
    const line = encodeLine(message);
    expect(JSON.parse(line)).toStrictEqual(JSON.parse(raw));
    expect(parseFixtureName(name)).toBeDefined();
  });

  it.each(names)('%s payload round-trips through its typed schema', (name) => {
    const message = decodeMessage(fixtureText(name, dir));
    const { method, kind } = parseFixtureName(name)!;
    switch (kind) {
      case 'request': return checkParams(method, message.params);
      case 'response': return checkResult(method, message.result);
      case 'notification': return checkNotification(method, message.params);
      default: throw new Error(`unexpected fixture kind ${kind}`);
    }
  });

  it('cover every method, notification and app request', () => {
    const parsed = names.map(parseFixtureName).filter((p) => p !== undefined);
    const has = (method: string, kind: string) => parsed.some((p) => p.method === method && p.kind === kind);
    for (const m of [...Object.values(ClaudeMethod), ...Object.values(AppRequest)]) {
      expect(has(m, 'request'), `${m} request fixture`).toBe(true);
      expect(has(m, 'response'), `${m} response fixture`).toBe(true);
    }
    for (const n of Object.values(ClaudeNotification)) expect(has(n, 'notification'), `${n} fixture`).toBe(true);
  });

  it('keeps selected and selectedHold through decode', () => {
    const message = decodeMessage(fixtureText('app.state.response.selection.json', dir));
    const state = C.stateResult.parse(message.result);
    expect(state.selection).toStrictEqual(['c5-eye']);
    expect(state.selectedHold).toBe(6);
    expect(state.selected?.[0]).toMatchObject({ id: 'c5-eye', tag: 'img', box: { x: 120, y: 64.5, w: 320, h: 180 }, made: 'app' });
    expect(state.selected?.[0]?.builds).toStrictEqual([{ beat: 'tools.rr', index: 0 }]);
    expect(() => C.stateResult.parse({ ...(message.result as object), selected: [{ id: 'x' }] })).toThrow();
  });

  it('keeps an unknown made, rejects made null and over-long text', () => {
    const result = decodeMessage(fixtureText('app.state.response.selection.json', dir)).result as { selected: object[] };
    const withFirst = (patch: object) => ({ ...result, selected: [{ ...result.selected[0], ...patch }] });
    expect(C.stateResult.parse(withFirst({ made: 'human' })).selected?.[0]?.made).toBe('human');
    expect(() => C.stateResult.parse(withFirst({ made: null }))).toThrow();
    expect(() => C.stateResult.parse(withFirst({ text: 'x'.repeat(201) }))).toThrow();
  });
});

describe('models and efforts', () => {
  it('lists efforts and models in menu order with their labels', () => {
    expect(EFFORTS).toStrictEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(EFFORTS.map(effortLabel)).toStrictEqual(['Low', 'Medium', 'High', 'Extra high', 'Max']);
    expect(MODELS).toStrictEqual(['claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
    expect(MODELS.map(modelLabel)).toStrictEqual(['Fable 5.1', 'Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5']);
    expect(MODELS.map(modelDetail)).toStrictEqual([
      'Most capable, highest cost', 'Strong and balanced (default)', 'Faster, lower cost', 'Fastest, lowest cost',
    ]);
    expect(STANDARD_MODEL).toBe('claude-opus-5-5');
  });

  it('send params keep optional members absent', () => {
    expect(C.sendParams.parse({ text: 'x', effort: 'xhigh' })).toStrictEqual({ text: 'x', effort: 'xhigh' });
    expect(() => C.sendParams.parse({ text: 'x', effort: 'huge' })).toThrow();
    expect(() => C.statusParams.parse({ state: 'busy' })).toThrow();
  });

  it('send params refuse the context selections the sidecar refuses', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `#e${i}`);
    expect(C.sendParams.parse({ text: 'x', context: { selection: ids(64) } }).context?.selection).toHaveLength(64);
    expect(() => C.sendParams.parse({ text: 'x', context: { selection: ids(65) } })).toThrow();
    expect(() => C.sendParams.parse({ text: 'x', context: { selection: [''] } })).toThrow();
    expect(() => C.sendParams.parse({ text: 'x', context: { selection: ['a>b'] } })).toThrow();
  });
});

describe('client calls', () => {
  function connected() {
    const f = new FakeFactory((t) => {
      t.onRequest = (m) => {
        switch (m.method) {
          case 'claude.send': return [response(m.id!, { turn: 3 })];
          case 'claude.interrupt': return [response(m.id!, { interrupted: true })];
          case 'claude.reset': return [response(m.id!, {})];
          default: return [];
        }
      };
    });
    const client = new SidecarClient({ transport: f.make });
    client.start();
    return { f, client };
  }

  it('claudeSend, claudeInterrupt and claudeReset speak the wire methods', async () => {
    const { f, client } = connected();
    expect(await claudeSend(client, { text: 'hi', effort: 'low' })).toStrictEqual({ turn: 3 });
    expect(await claudeInterrupt(client)).toStrictEqual({ interrupted: true });
    await claudeReset(client);
    expect(f.last.sent.map((m) => [m.method, m.params])).toStrictEqual([
      ['claude.send', { text: 'hi', effort: 'low' }], ['claude.interrupt', undefined], ['claude.reset', undefined],
    ]);
  });
});

describe('app request routing', () => {
  const ask = { tool: 'Write', title: 't', summary: 's', reason: 'r', scope: 'Write in ../x' };
  const stateResult = { t: 5, playing: false, selection: [], pinned: false };

  function target(overrides: Partial<AppRequestTarget> = {}): AppRequestTarget {
    return {
      ask: async () => 'allowTalk',
      state: () => stateResult,
      goto: async (p) => ({ t: p.t }),
      ...overrides,
    };
  }

  /** Sends one request from the "sidecar" through a real client and returns the reply. */
  async function route(t: AppRequestTarget, method: string, params?: JSONValue) {
    const f = new FakeFactory();
    const client = new SidecarClient({ transport: f.make });
    client.start();
    client.setRequestHandler(createAppRequestHandler(t));
    f.last.emit(rpcRequest(7, method, params));
    await until(() => f.last.sent.length > 0);
    return f.last.sent[0]!;
  }

  it('answers app.ask with the decision', async () => {
    expect(await route(target(), 'app.ask', ask)).toStrictEqual(response(7, { decision: 'allowTalk' }));
  });

  it('answers app.state, with or without params', async () => {
    expect(await route(target(), 'app.state')).toStrictEqual(response(7, stateResult));
    expect(await route(target(), 'app.state', {})).toStrictEqual(response(7, stateResult));
  });

  it('answers app.goto with where the canvas went', async () => {
    expect(await route(target(), 'app.goto', { t: 12.5, beat: 'a.b' })).toStrictEqual(response(7, { t: 12.5 }));
  });

  it('replies -32601 for an unknown method', async () => {
    expect(await route(target(), 'app.nope')).toStrictEqual(
      errorResponse(7, { code: -32601, message: 'the app does not handle app.nope' }),
    );
  });

  it('replies -32602 for bad params', async () => {
    const asked = await route(target(), 'app.ask', { tool: 'Write' });
    expect(asked.error?.code).toBe(-32602);
    expect(asked.error?.message).toMatch(/^app\.ask: /);
    const noParams = await route(target(), 'app.goto');
    expect(noParams.error?.code).toBe(-32602);
    expect(noParams.error?.message).toMatch(/^app\.goto: /);
    expect((await route(target(), 'app.goto', { t: 'soon' })).error?.code).toBe(-32602);
  });

  it('replies -32603 when the handler fails', async () => {
    const boom = target({ ask: () => Promise.reject(new Error('boom')), state: () => { throw new Error('bang'); } });
    expect(await route(boom, 'app.ask', ask)).toStrictEqual(errorResponse(7, { code: -32603, message: 'Error: boom' }));
    expect(await route(boom, 'app.state')).toStrictEqual(errorResponse(7, { code: -32603, message: 'Error: bang' }));
  });

  it('a result the app cannot encode is an internal error too', async () => {
    const bad = target({ state: () => ({ ...stateResult, t: 'x' as unknown as number }) });
    expect((await route(bad, 'app.state')).error?.code).toBe(-32603);
  });
});
