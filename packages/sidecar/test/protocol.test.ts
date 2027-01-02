// Contract tests: every fixture in tests/rpc is a valid message of the kind and method its file
// name says. apps/mac/Tests/SageTalkCoreTests/RPCFixtureTests.swift decodes the same files.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EDIT_OPS, ErrorCode, MAX_DELETE_KEYS, METHOD_NAMES, NOTIFICATION_NAMES, classify, checkErrorObject, notificationCheckers, paramCheckers, resultCheckers,
  type MethodName, type NotificationName,
} from '../src/protocol.ts';
import { RPC_FIXTURES } from './helpers.ts';

const KINDS = ['request', 'response', 'notification', 'error'] as const;
type Kind = (typeof KINDS)[number];

export function parseFixtureName(file: string): { method: string; kind: Kind } {
  const tokens = path.basename(file, '.json').split('.');
  const k = tokens.findIndex((t) => (KINDS as readonly string[]).includes(t));
  if (k < 0) throw new Error(`${file}: name has no kind token`);
  return { method: tokens.slice(0, k).join('.'), kind: tokens[k] as Kind };
}

const files = fs.readdirSync(RPC_FIXTURES).filter((f) => f.endsWith('.json')).sort();
const load = (f: string): unknown => JSON.parse(fs.readFileSync(path.join(RPC_FIXTURES, f), 'utf8'));

describe('tests/rpc fixtures', () => {
  it('exist', () => expect(files.length).toBeGreaterThan(20));

  it.each(files)('%s', (f) => {
    const { method, kind } = parseFixtureName(f);
    const msg = load(f);
    const c = classify(msg);
    expect(c.type, `${f} envelope`).toBe(kind);
    switch (c.type) {
      case 'request':
        expect(c.msg.method).toBe(method);
        expect(paramCheckers[method as MethodName](c.msg.params)).toEqual([]);
        break;
      case 'response':
        expect(resultCheckers[method as MethodName](c.msg.result)).toEqual([]);
        break;
      case 'notification':
        expect(c.msg.method).toBe(method);
        expect(notificationCheckers[method as NotificationName](c.msg.params)).toEqual([]);
        break;
      case 'error':
        expect(checkErrorObject(c.msg.error)).toEqual([]);
        expect(Object.values(ErrorCode)).toContain(c.msg.error.code);
        break;
      default:
        throw new Error(`${f}: ${c.reason}`);
    }
  });

  it('cover every method, notification and wire error code', () => {
    const seen = files.map(parseFixtureName);
    for (const m of METHOD_NAMES) {
      expect(seen, `${m} request`).toContainEqual({ method: m, kind: 'request' });
      expect(seen, `${m} response`).toContainEqual({ method: m, kind: 'response' });
    }
    for (const n of NOTIFICATION_NAMES) expect(seen, n).toContainEqual({ method: n, kind: 'notification' });
    const codes = new Set(files.filter((f) => parseFixtureName(f).kind === 'error').map((f) => (load(f) as { error: { code: number } }).error.code));
    for (const [name, code] of Object.entries(ErrorCode)) if (name !== 'Timeout') expect(codes, name).toContain(code);
  });
});

describe('editing fixtures', () => {
  it('cover every talk.edit op', () => {
    const ops = files.filter((f) => f.startsWith('talk.edit.request.')).map((f) => (load(f) as { params: { op: string } }).params.op);
    for (const op of EDIT_OPS) expect(ops, op).toContain(op);
  });
  it('reject bad args', () => {
    const check = paramCheckers['talk.edit'];
    expect(check({ op: 'setHold', args: { ref: 'a.b', hold: -1 } })).toEqual(['params.args.hold: expected a non-negative number or null']);
    expect(check({ op: 'nope', args: {} })[0]).toMatch(/^params.op: expected one of/);
    expect(check({ op: 'setStyle', args: { id: 'x', style: { position: 'fixed' } } })).toHaveLength(1);
    expect(check({ op: 'setStyle', args: { id: 'x', style: { color: 5 } } })).toHaveLength(1);
    expect(check({ op: 'setStyle', args: { id: 'x', style: { color: '#fff', textAlign: 'center', fontWeight: 700, fontStyle: null } } })).toEqual([]);
    expect(check({ op: 'setStyle', args: { id: 'x', style: { background: 'var(--a1)', borderWidth: '2px', borderStyle: 'solid', borderRadius: 4, opacity: 0.5, zIndex: 3 } } })).toEqual([]);
    expect(check({ op: 'setStyle', args: { id: 'x', style: { opacity: 2 } } })).toHaveLength(1);
    expect(check({ op: 'setStyle', args: { id: 'x', style: { borderStyle: 'groove' } } })).toHaveLength(1);
    expect(check({ op: 'setStyle', args: { id: 'x', style: { zIndex: -1 } } })).toHaveLength(1);
    for (const style of [{ opacity: '2' }, { opacity: 'auto' }, { zIndex: '-5' }, { zIndex: 'auto' }, { zIndex: '0x10' }, { zIndex: 1e21 }, { background: 'url(javascript:alert(1))' }, { background: 'expression(alert(1))' }, { left: 'url(x)' }]) {
      expect(check({ op: 'setStyle', args: { id: 'x', style } })).toHaveLength(1);
    }
    expect(check({ op: 'setStyle', args: { id: 'x', style: { opacity: '0.25', zIndex: 'var(--z)' } } })).toEqual([]);
    expect(check({ op: 'setSvgAttrs', args: { id: 'x', attrs: { x: 1, stroke: '#000', fill: null } } })).toEqual([]);
    expect(check({ op: 'setSvgAttrs', args: { id: 'x', attrs: { x: Infinity } } })).toHaveLength(1);
    expect(check({ op: 'setSvgAttrs', args: { id: 'need1>svg>rect:2', attrs: {} } })).toHaveLength(1);
    expect(check({ op: 'setStyle', args: { id: 'x', style: { rotate: 45 } } })).toEqual([]);
    expect(check({ op: 'setStyle', args: { id: 'x', style: { rotate: '-30deg' } } })).toEqual([]);
    expect(check({ op: 'setStyle', args: { id: 'x', style: { rotate: null } } })).toEqual([]);
    for (const rotate of [{ deg: 45 }, 400, '45', '1turn', 'var(--r)']) {
      const p = check({ op: 'setStyle', args: { id: 'x', style: { rotate } } });
      expect(p, String(rotate)).toHaveLength(1);
      expect(p[0]).toContain('rotate as degrees from -360 to 360');
    }
    expect(check({ op: 'setText', args: { id: 'x', html: 'y', extra: 1 } })).toEqual(["params.args: unexpected 'extra'"]);
    expect(check({ op: 'insertBeat', args: { chapter: 'c', index: 0, beat: { id: 'b' } } })).toHaveLength(1);
    expect(check({ op: 'reorderElement', args: { id: 'x', to: 'top' } })).toEqual(['params.args.to: expected front, back, forward, backward or {index}']);
    expect(check({ op: 'reorderElement', args: { id: 'x', to: { index: 2 } } })).toEqual([]);
    expect(check({ op: 'deleteElement', args: { id: 'x', scene: 'scenes/a.html' } })).toEqual([]);
    const group = { ids: ['a', 'b'], id: 'g', box: { left: 0, top: 0, width: 10, height: 10 }, children: { a: { left: 0, top: 0 }, b: { left: 5, top: 5 } } };
    expect(check({ op: 'groupElements', args: { ...group, made: 'claude', scene: 'scenes/x.html' } })).toEqual([]);
    expect(check({ op: 'groupElements', args: { ...group, made: 'user' } })).toEqual(['params.args.made: expected app or claude']);
    expect(check({ op: 'groupElements', args: { ...group, box: { left: 0, top: 0, width: 10 } } })).toHaveLength(1);
    expect(check({ op: 'groupElements', args: { ...group, box: { ...group.box, width: -1 } } })).toHaveLength(1);
    expect(check({ op: 'groupElements', args: { ...group, ids: [] } })).toHaveLength(1);
    expect(check({ op: 'groupElements', args: { ...group, children: { a: { left: 'x', top: 0 } } } })).toHaveLength(1);
    expect(check({ op: 'ungroupElement', args: { id: 'g', children: group.children, scene: 'scenes/x.html' } })).toEqual([]);
    expect(check({ op: 'ungroupElement', args: { id: 'g', children: { a: { left: 0 } } } })).toHaveLength(1);
    expect(check({ op: 'ungroupElement', args: { children: group.children } })).toHaveLength(1);
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const children = JSON.parse(`{"${key}": {"left": 1, "top": 2}, "a": {"left": 0, "top": 0}}`);
      expect(check({ op: 'groupElements', args: { ...group, children } })).toHaveLength(1);
      expect(check({ op: 'ungroupElement', args: { id: 'g', children } })).toHaveLength(1);
    }
    const keys = (n: number) => Array.from({ length: n }, (_, i) => `k${i}`);
    expect(check({ op: 'deleteSvgParts', args: { keys: keys(MAX_DELETE_KEYS) } })).toEqual([]);
    expect(check({ op: 'deleteSvgParts', args: { keys: keys(MAX_DELETE_KEYS + 1) } })).toEqual([`params.args.keys: expected an array of 1 to ${MAX_DELETE_KEYS} strings`]);
    expect(check({ op: 'deleteSvgParts', args: { keys: [] } })).toHaveLength(1);
    expect(paramCheckers['talk.revert']({ patches: [{ file: '/etc/passwd', range: [0, 1], newText: '' }], digests: {} })).toEqual(['params.patches[0].file: expected a relative path']);
    expect(paramCheckers['talk.revert']({ patches: [], digests: { 'a.html': 'xyz' } })).toEqual(['params.digests: expected {file: sha256 hex}']);
  });
  it('cap pasteElement html at 256 KB', () => {
    const check = paramCheckers['talk.edit'];
    const paste = (html: string) => ({ op: 'pasteElement', args: { id: 'p', root: 'c5', html, dx: 0, dy: 0 } });
    expect(check(paste('<div></div>'))).toEqual([]);
    expect(check(paste('x'.repeat(256 * 1024 + 1)))).toEqual(['params.args.html: expected a string of at most 256 KB']);
    expect(check({ ...paste('<b></b>'), args: { ...paste('<b></b>').args, made: 'robot' } })).toEqual(["params.args.made: expected 'app' or 'claude'"]);
  });
  it('check setCue keys and set values', () => {
    const check = paramCheckers['talk.edit'];
    const key = { method: 'in', sel: '#a', nth: 0, text: "B.in('#a', 0)" };
    const cue = (set: unknown, k: unknown = key) => ({ op: 'setCue', args: { ref: 'a.b', key: k, set } });
    const SET = 'params.args.set: expected {t?, dur?, method?, opts?} with opts values number, string, boolean or null under identifier keys';
    expect(check(cue({ t: 1, dur: 0.5, method: 'out', opts: { ease: 'inOut', y: null, fade: false, x: -3 } }))).toEqual([]);
    expect(check(cue({ opts: { ease: { in: 1 } } }))).toEqual([SET]);
    expect(check(cue({ opts: { 'not-ident': 1 } }))).toEqual([SET]);
    expect(check(cue({ opts: { y: [1] } }))).toEqual([SET]);
    for (const k of ['__proto__', 'constructor', 'prototype']) expect(check(cue({ opts: JSON.parse(`{"${k}":1}`) }))).toEqual([SET]);
    expect(check(cue({ t: null }))).toEqual([SET]);
    expect(check(cue({ nope: 1 }))).toEqual([SET]);
    expect(check(cue({}, { ...key, sel: null }))).toEqual([]);
    expect(check(cue({}, { ...key, nth: -1 }))).toEqual(['params.args.key: expected {method, sel: string or null, nth, text}']);
    expect(check(cue({ t: 1 }, { method: 'in', nth: 0, text: 'x' }))).toHaveLength(1);
  });
  it('check deleteCue keys', () => {
    const check = paramCheckers['talk.edit'];
    const key = { method: 'in', sel: null, nth: 0, text: "B.in(d, 0)" };
    expect(check({ op: 'deleteCue', args: { ref: 'a.b', key } })).toEqual([]);
    expect(check({ op: 'deleteCue', args: { ref: 'a.b', key: { ...key, nth: 1.5 } } })).toEqual(['params.args.key: expected {method, sel: string or null, nth, text}']);
    expect(check({ op: 'deleteCue', args: { ref: 'a.b', key, set: {} } })).toHaveLength(1);
    expect(check({ op: 'batch', args: { title: 'Remove', ops: [{ op: 'deleteCue', args: { ref: 'a.b', key } }] } })).toEqual([]);
  });
  it('check insertCue methods and option values', () => {
    const check = paramCheckers['talk.edit'];
    const ins = (cue: unknown) => ({ op: 'insertCue', args: { ref: 'a.b', cue } });
    const CUE = 'params.args.cue: expected {method, sel, t, dur?, opts?}: method a CUE_OPTIONS method, opts values number, string or boolean under identifier keys';
    const ok = { method: 'in', sel: '#a', t: 1, dur: 0.5, opts: { ease: 'inOut', fade: false } };
    expect(check(ins(ok))).toEqual([]);
    expect(check(ins({ method: 'show', sel: null, t: 0 }))).toEqual([]);
    for (const method of ['nope', 'lib', 'toString', '__proto__', 1]) expect(check(ins({ ...ok, method }))).toEqual([CUE]);
    for (const opts of [{ ease: { a: 1 } }, { y: [1] }, { y: null }, { 'a-b': 1 }, JSON.parse('{"__proto__":1}')]) expect(check(ins({ ...ok, opts }))).toEqual([CUE]);
    for (const bad of [{ t: '1' }, { t: Infinity }, { dur: null }, { sel: 3 }, { extra: 1 }]) expect(check(ins({ ...ok, ...bad }))).toEqual([CUE]);
    expect(check(ins({ method: 'in', t: 1 }))).toEqual([CUE]);
    expect(check({ op: 'batch', args: { title: 'Add', ops: [ins(ok)] } })).toEqual([]);
  });
  it('check each batch step and refuse nesting and empty ops', () => {
    const check = paramCheckers['talk.edit'];
    const hold = { op: 'setHold', args: { ref: 'a.b', hold: 1 } };
    const batch = (ops: unknown[], title: unknown = 'Group') => ({ op: 'batch', args: { title, ops } });
    expect(check(batch([hold, hold]))).toEqual([]);
    expect(check(batch([hold, { op: 'setHold', args: { ref: 'a.b', hold: -1 } }]))).toEqual(['params.args.ops[1].args.hold: expected a non-negative number or null']);
    expect(check(batch([hold, batch([hold])]))).toEqual(['params.args.ops[1].op: a batch cannot contain a batch']);
    expect(check(batch([]))).toEqual(['params.args.ops: expected 1 to 200 ops']);
    expect(check(batch(Array.from({ length: 201 }, () => hold)))).toEqual(['params.args.ops: expected 1 to 200 ops']);
    expect(check(batch([hold], ''))).toEqual(['params.args.title: expected a non-empty string']);
    expect(check(batch([hold], ' \t '))).toEqual(['params.args.title: expected a non-empty string']);
    expect(check({ op: 'batch', args: { ops: [hold] } })).toEqual(["params.args: missing 'title'"]);
  });
});

describe('validators reject drift', () => {
  it('a renamed result field', () => {
    const r = (load('talk.open.response.json') as { result: Record<string, unknown> }).result;
    const { filmURL, ...rest } = r;
    expect(resultCheckers['talk.open']({ ...rest, filmUrl: filmURL })).toEqual(expect.arrayContaining(["result: missing 'filmURL'", "result: unexpected 'filmUrl'"]));
  });
  it('a bad enum value', () => {
    expect(notificationCheckers['talk.changed']({ paths: [], source: 'robot' })).toEqual(['params.source: bad value']);
  });
  it('a malformed hold', () => {
    const p = resultCheckers['talk.layout']({ holds: [{ index: 0, at: -1, label: 'x', backup: false, beat: 'a.b', chapter: 'a', auto: false }], duration: 1, diagnostics: [] });
    expect(p).toEqual(['result.holds[0].index: expected a positive integer', 'result.holds[0].at: expected a non-negative number']);
  });
  it('envelopes', () => {
    expect(classify({ jsonrpc: '1.0', id: 1, method: 'x' }).type).toBe('invalid');
    expect(classify({ jsonrpc: '2.0', id: 'a', method: 'x' }).type).toBe('invalid');
    expect(classify({ jsonrpc: '2.0', id: 1 }).type).toBe('invalid');
    expect(classify([]).type).toBe('invalid');
  });
});
