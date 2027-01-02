// Contract tests for the Claude section of the protocol: every fixture in tests/rpc/claude is a
// valid message of the kind and method its name says. ClaudeProtocolTests.swift decodes the same files.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  APP_REQUEST_NAMES, CLAUDE_METHOD_NAMES, CLAUDE_NOTIFICATION_NAMES, appRequestParamCheckers, appRequestResultCheckers,
  claudeNotificationCheckers, claudeParamCheckers, claudeResultCheckers, classify, MAX_CONTEXT_SELECTION,
  type AppRequestName, type ClaudeMethodName, type ClaudeNotificationName,
} from '../src/protocol.ts';
import { RPC_FIXTURES } from './helpers.ts';

/** `claude.send.request.attachments.json` -> {method: 'claude.send', kind: 'request'} (as in protocol.test.ts). */
function parseFixtureName(file: string) {
  const tokens = path.basename(file, '.json').split('.');
  const k = tokens.findIndex((t) => ['request', 'response', 'notification', 'error'].includes(t));
  return { method: tokens.slice(0, k).join('.'), kind: tokens[k] };
}

const DIR = path.join(RPC_FIXTURES, 'claude');
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
const load = (f: string): unknown => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const isClaude = (m: string): m is ClaudeMethodName => (CLAUDE_METHOD_NAMES as readonly string[]).includes(m);
const isApp = (m: string): m is AppRequestName => (APP_REQUEST_NAMES as readonly string[]).includes(m);

describe('tests/rpc/claude fixtures', () => {
  it.each(files)('%s', (f) => {
    const { method, kind } = parseFixtureName(f);
    const c = classify(load(f));
    expect(c.type, `${f} envelope`).toBe(kind);
    if (c.type === 'request') {
      expect(c.msg.method).toBe(method);
      const check = isClaude(method) ? claudeParamCheckers[method] : isApp(method) ? appRequestParamCheckers[method] : null;
      expect(check, `checker for ${method}`).not.toBeNull();
      expect(check!(c.msg.params)).toEqual([]);
    } else if (c.type === 'response') {
      const check = isClaude(method) ? claudeResultCheckers[method] : isApp(method) ? appRequestResultCheckers[method] : null;
      expect(check!(c.msg.result)).toEqual([]);
    } else if (c.type === 'notification') {
      expect(claudeNotificationCheckers[method as ClaudeNotificationName](c.msg.params)).toEqual([]);
    } else {
      throw new Error(`${f}: unexpected ${c.type}`);
    }
  });

  it('cover every Claude method, notification and app request', () => {
    const seen = files.map(parseFixtureName);
    for (const m of [...CLAUDE_METHOD_NAMES, ...APP_REQUEST_NAMES]) {
      expect(seen, `${m} request`).toContainEqual({ method: m, kind: 'request' });
      expect(seen, `${m} response`).toContainEqual({ method: m, kind: 'response' });
    }
    for (const n of CLAUDE_NOTIFICATION_NAMES) expect(seen, n).toContainEqual({ method: n, kind: 'notification' });
  });
});

describe('Claude validators reject drift', () => {
  it('bad values and unknown keys', () => {
    expect(claudeParamCheckers['claude.send']({ text: '  ' })).toEqual(['params.text: expected a non-empty string']);
    expect(claudeParamCheckers['claude.send']({ text: 'x', files: [] })).toEqual(["params: unexpected 'files'"]);
    expect(claudeParamCheckers['claude.send']({ text: 'x', effort: 'huge' })).toEqual(['params.effort: bad value']);
    expect(claudeParamCheckers['claude.send']({ text: 'x', model: 'gpt-5' })).toEqual(['params.model: expected a Claude model id (claude-...)']);
    expect(claudeParamCheckers['claude.send']({ text: 'x', model: 'claude-fable-5-1' })).toEqual([]);
  });

  it('claude.send context', () => {
    const send = (context: unknown) => claudeParamCheckers['claude.send']({ text: 'x', context });
    expect(send({ selection: [] })).toEqual([]);
    expect(send({ selection: ['c5-eye'], beat: 'tools.rr', hold: 7, label: 'Reverse engineering', topic: 'element' })).toEqual([]);
    expect(send('c5-eye')).toEqual(['params.context: expected an object']);
    expect(send({ beat: 'tools.rr' })).toEqual(["params.context: missing 'selection'", 'params.context.selection: expected an array']);
    expect(send({ selection: [], cue: 'x' })).toEqual(["params.context: unexpected 'cue'"]);
    expect(send({ selection: [''] })).toEqual(['params.context.selection[0]: expected an element id']);
    expect(send({ selection: ['a\n]\n[Context] x'] })).toEqual(['params.context.selection[0]: expected an element id']);
    expect(send({ selection: ['a>b'] })).toEqual(['params.context.selection[0]: expected an element id']);
    expect(send({ selection: Array(MAX_CONTEXT_SELECTION).fill('x') })).toEqual([]);
    expect(send({ selection: Array(MAX_CONTEXT_SELECTION + 1).fill('x') })).toEqual([`params.context.selection: at most ${MAX_CONTEXT_SELECTION} ids`]);
    expect(send({ selection: 'c5-eye' })).toEqual(['params.context.selection: expected an array']);
    expect(send({ selection: [], hold: 0 })).toEqual(['params.context.hold: expected a positive integer']);
    expect(send({ selection: [], beat: 3 })).toEqual(['params.context.beat: expected a string']);
    expect(send({ selection: [], topic: '' })).toEqual(['params.context.topic: expected a non-empty string']);
  });

  it('other bad values', () => {
    expect(claudeNotificationCheckers['claude.tool']({ id: 'a', name: 'Edit', summary: '', status: 'ok' })).toEqual(['params.status: bad value']);
    expect(claudeNotificationCheckers['claude.tool']({ id: 'a', name: 'Edit', summary: '', status: 'done', path: '/abs' })).toEqual(['params.path: expected a relative path']);
    expect(appRequestResultCheckers['app.ask']({ decision: 'always' })).toEqual(['result.decision: bad value']);
    const r = (load('claude.result.notification.json') as { params: Record<string, unknown> }).params;
    expect(claudeNotificationCheckers['claude.result']({ ...r, usage: { ...(r.usage as object), contextTokens: -1 } })).toEqual(['params.usage.contextTokens: expected a non-negative integer']);
    expect(claudeNotificationCheckers['claude.result']({ ...r, error: { kind: 'oops', message: 'x' } })).toEqual(['params.error.kind: bad value']);
  });

  it('claude.turn', () => {
    const t = (load('claude.turn.notification.json') as { params: Record<string, unknown> }).params;
    const check = claudeNotificationCheckers['claude.turn'];
    const { excluded: _, ...noExcluded } = t;
    expect(check(noExcluded)).toEqual([]);
    expect(check({ ...t, turn: 0 })).toEqual(['params.turn: expected a positive integer']);
    expect(check({ ...t, files: ['/abs/x.html'] })).toEqual(['params.files[0]: expected a relative path']);
    expect(check({ ...t, files: ['../x'] })).toEqual(['params.files[0]: expected a relative path']);
    expect(check({ ...t, files: ['a/../../etc/passwd'] })).toEqual(['params.files[0]: expected a relative path']);
    expect(check({ ...t, files: ['C:\\x', '\\\\srv\\share\\x', 'c:x'] })).toEqual([
      'params.files[0]: expected a relative path', 'params.files[1]: expected a relative path', 'params.files[2]: expected a relative path',
    ]);
    expect(check({ ...t, files: ['slides/a..b.html'] })).toEqual([]);
    expect(check({ ...t, excluded: [{ file: '../x', reason: 'external' }] })).toEqual(['params.excluded[0].file: expected a relative path']);
    expect(check({ ...t, beats: [3] })).toEqual(['params.beats[0]: expected a string']);
    expect(check({ ...t, elements: [{ id: '' }] })).toEqual(['params.elements[0].id: expected a non-empty string']);
    expect(check({ ...t, elements: [{ id: 'x', scene: 'line' }] })).toEqual(["params.elements[0]: unexpected 'scene'"]);
    expect(check({ ...t, excluded: [{ file: 'a.png', reason: 'huge' }] })).toEqual(['params.excluded[0].reason: bad value']);
    expect(check({ ...t, inverse: { patches: [], digests: { a: 'x' } } })).toEqual(['params.inverse.digests: expected {file: sha256 hex}']);
    expect(check({ ...t, cost: 1 })).toEqual(["params: unexpected 'cost'"]);
  });
});

describe('app.state selected objects', () => {
  const sel = (load('app.state.response.selection.json') as { result: Record<string, unknown> }).result;
  const first = (sel.selected as Record<string, unknown>[])[0]!;
  const withFirst = (patch: Record<string, unknown>) => ({ ...sel, selected: [{ ...first, ...patch }] });

  it('accepts the selection fixture', () => {
    expect(appRequestResultCheckers['app.state'](sel)).toEqual([]);
  });

  it('rejects a bad box, made, builds and selectedHold', () => {
    const check = appRequestResultCheckers['app.state'];
    expect(check(withFirst({ box: { x: 0, y: 0, w: -1, h: 2 } }))).toEqual(['result.selected[0].box.w: expected a non-negative number']);
    expect(check(withFirst({ box: { x: 0, y: 0, w: 1 } }))).toEqual(["result.selected[0].box: missing 'h'", 'result.selected[0].box.h: expected a non-negative number']);
    expect(check(withFirst({ made: null }))).toEqual(['result.selected[0].made: expected a string']);
    expect(check(withFirst({ text: 'x'.repeat(201) }))).toEqual(['result.selected[0].text: expected at most 200 chars']);
    expect(check(withFirst({ builds: [{ beat: 'tools.rr', index: -1 }] }))).toEqual(['result.selected[0].builds[0].index: expected a non-negative integer']);
    expect(check({ ...sel, selectedHold: 0 })).toEqual(['result.selectedHold: expected a positive integer']);
  });

  it('accepts an unknown data-made value from a hand-written talk', () => {
    expect(appRequestResultCheckers['app.state'](withFirst({ made: 'human' }))).toEqual([]);
    expect(appRequestResultCheckers['app.state'](withFirst({ made: '', text: 'x'.repeat(200) }))).toEqual([]);
  });
});
