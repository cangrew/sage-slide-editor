// The same tests/rpc/*.json fixtures the sidecar's vitest suite validates (PLAN 12.5): each one
// must decode into an RPCMessage and re-encode to the same JSON, and its payload must round-trip
// through the typed schema for its method, so a field renamed or added on either side fails.
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { decodeMessage, encodeLine, isResponse } from '../src/rpc.ts';
import { ErrorCode, Method, Notification, schemas as P } from '../src/sidecar-protocol.ts';
import { MAX_DELETE_KEYS as CORE_MAX_DELETE_KEYS } from '../../core/src/edit-svg.ts';
import { EDIT_OP_NAMES, MAX_DELETE_KEYS, editOpElementId, editOpSchema, editOpTitle, inverseSchema, editResultSchema, isTextFormat, styleArgsPx, styleArgsSchema } from '../src/edit-protocol.ts';
import { stableStringify, type JSONValue } from '../src/json.ts';
import { fixtureJSON, fixtureNames, fixtureText, parseFixtureName, rpcDir } from './support/fixtures.ts';

const names = fixtureNames();

/** Decodes into the schema's type and re-encodes; strict equality catches unknown and missing fields. */
function roundTrip(value: JSONValue | undefined, schema: z.ZodType) {
  expect(value).toBeDefined();
  expect(schema.parse(value)).toStrictEqual(value);
}

function checkParams(method: string, params: JSONValue | undefined) {
  switch (method) {
    case Method.open: return roundTrip(params, P.openParams);
    case Method.watch: return roundTrip(params, P.watchParams);
    case Method.edit: return roundTrip(params, editOpSchema);
    case Method.revert: return roundTrip(params, inverseSchema);
    default:
      // Parameterless methods: absent, or an empty object.
      expect(params === undefined || stableStringify(params) === '{}', `${method} takes no params`).toBe(true);
  }
}

function checkResult(method: string, result: JSONValue | undefined) {
  const schema = {
    [Method.ping]: P.pingResult,
    [Method.shutdown]: P.empty,
    [Method.close]: P.empty,
    [Method.open]: P.openResult,
    [Method.build]: P.buildResult,
    [Method.layout]: P.layoutResult,
    [Method.watch]: P.watchResult,
    [Method.edit]: editResultSchema,
    [Method.revert]: editResultSchema,
  }[method];
  expect(schema, `no typed schema for ${method} result`).toBeDefined();
  roundTrip(result, schema!);
}

describe('RPC fixtures', () => {
  it('are present', () => {
    expect(names.length, `expected tests/rpc fixtures at ${rpcDir}`).toBeGreaterThan(20);
  });

  it.each(names)('%s round-trips through RPCMessage', (name) => {
    const raw = fixtureText(name);
    const original = JSON.parse(raw) as unknown;
    const message = decodeMessage(raw);
    const line = encodeLine(message);
    expect(line.endsWith('\n')).toBe(true);
    expect(line.slice(0, -1)).not.toContain('\n');
    expect(JSON.parse(line)).toStrictEqual(original);

    const parsed = parseFixtureName(name);
    expect(parsed).toBeDefined();
    const { method, kind } = parsed!;
    switch (kind) {
      case 'request': expect(message.id !== undefined && message.method === method).toBe(true); break;
      case 'notification': expect(message.id === undefined && message.method === method).toBe(true); break;
      case 'response': expect(isResponse(message) && message.result !== undefined && message.error === undefined).toBe(true); break;
      case 'error': expect(message.method === undefined && message.result === undefined && message.error !== undefined).toBe(true); break;
    }
  });

  it.each(names)('%s payload round-trips through its typed schema', (name) => {
    const message = decodeMessage(fixtureText(name));
    const { method, kind } = parseFixtureName(name)!;
    switch (kind) {
      case 'request': return checkParams(method, message.params);
      case 'response': return checkResult(method, message.result);
      case 'notification':
        if (method === Notification.changed) return roundTrip(message.params, P.changedParams);
        if (method === Notification.built) return roundTrip(message.params, P.builtParams);
        throw new Error(`no typed schema for notification ${method}`);
      case 'error':
        expect(Object.values(ErrorCode), `unknown error code ${message.error!.code}`).toContain(message.error!.code);
    }
  });

  it('cover every method and notification', () => {
    const parsed = names.map(parseFixtureName).filter((p) => p !== undefined);
    const has = (method: string, kind: string) => parsed.some((p) => p.method === method && p.kind === kind);
    for (const m of [Method.ping, Method.shutdown, Method.open, Method.close, Method.build, Method.layout, Method.watch, Method.edit, Method.revert]) {
      expect(has(m, 'request'), `${m} request fixture`).toBe(true);
      expect(has(m, 'response'), `${m} response fixture`).toBe(true);
    }
    for (const n of [Notification.changed, Notification.built]) expect(has(n, 'notification'), `${n} fixture`).toBe(true);
  });

  it('have a request fixture for every edit op', () => {
    const seen = new Set<string>();
    for (const name of names.filter((n) => n.startsWith('talk.edit.request.'))) {
      seen.add(editOpSchema.parse(decodeMessage(fixtureText(name)).params).op);
    }
    expect([...seen].sort()).toStrictEqual([...EDIT_OP_NAMES].sort());
  });

  it('edit ops keep explicit nulls', () => {
    const op = { op: 'setStyle', args: { id: 'a', style: { left: 10, fontSize: null } } } as const;
    const json = JSON.stringify(editOpSchema.parse(op));
    expect(json).toContain('"fontSize":null');
    expect(json).not.toContain('width');
    expect(JSON.stringify(editOpSchema.parse({ op: 'setHold', args: { ref: 'a.b', hold: null } }))).toContain('"hold":null');
    expect(() => editOpSchema.parse({ op: 'setHold', args: { ref: 'a.b' } })).toThrow();
    const builds = editOpSchema.parse({ op: 'setBuilds', args: { ref: 'a.b', builds: null } });
    expect(JSON.stringify(builds)).toContain('"builds":null');
    expect(editOpTitle(builds)).toBe('Timing');
    const step = { sel: '#a', preset: 'rise', t: 1, params: { dy: 40 } };
    expect(editOpSchema.parse({ op: 'setBuilds', args: { ref: 'a.b', builds: [step] } })).toStrictEqual({ op: 'setBuilds', args: { ref: 'a.b', builds: [step] } });
    const after = { sel: '#b', preset: 'fly-in', start: 'after' };
    expect(editOpSchema.parse({ op: 'setBuilds', args: { ref: 'a.b', builds: [after] } })).toStrictEqual({ op: 'setBuilds', args: { ref: 'a.b', builds: [after] } });
    expect(() => editOpSchema.parse({ op: 'setBuilds', args: { ref: 'a.b', builds: [{ sel: '#b', t: '1' }] } })).toThrow();
    const removal = editOpSchema.parse((fixtureJSON('talk.edit.request.setPreset-remove.json') as { params: unknown }).params);
    expect(JSON.stringify(removal)).toContain('"preset":null');
    expect(editOpTitle(removal)).toBe('Animation Preset');
    expect(() => editOpSchema.parse({ op: 'setPreset', args: { id: 'fly-in' } })).toThrow();
    expect(() => editOpSchema.parse({ op: 'setPreset', args: { id: 'fly-in', preset: [] } })).toThrow();
    const proto = JSON.parse('{"op":"setPreset","args":{"id":"a","preset":{"__proto__":{"x":1},"id":"a"}}}');
    expect(() => editOpSchema.parse(proto)).toThrow();
    const kept = { op: 'setPreset', args: { id: 'a', preset: { id: 'a', calls: [{ fn: 'anim' }] } } };
    expect(editOpSchema.parse(kept)).toStrictEqual(kept);
    // app-core cannot import core at runtime, so tie its bound to core's here
    expect(MAX_DELETE_KEYS).toBe(CORE_MAX_DELETE_KEYS);
    const keys = (n: number) => Array.from({ length: n }, (_, i) => `k${i}`);
    expect(editOpSchema.safeParse({ op: 'deleteSvgParts', args: { keys: keys(MAX_DELETE_KEYS) } }).success).toBe(true);
    expect(editOpSchema.safeParse({ op: 'deleteSvgParts', args: { keys: keys(MAX_DELETE_KEYS + 1) } }).success).toBe(false);
  });

  it('groupElements refuses what the sidecar checker refuses', () => {
    const args = { ids: ['a'], id: 'g', box: { left: -5, top: -5, width: 10, height: 10 }, children: { a: { left: 0, top: 0 } } };
    expect(editOpSchema.safeParse({ op: 'groupElements', args }).success).toBe(true);
    expect(editOpSchema.safeParse({ op: 'groupElements', args: { ...args, ids: [] } }).success).toBe(false);
    expect(editOpSchema.safeParse({ op: 'groupElements', args: { ...args, box: { ...args.box, width: -1 } } }).success).toBe(false);
    expect(editOpSchema.safeParse({ op: 'groupElements', args: { ...args, box: { ...args.box, height: -1 } } }).success).toBe(false);
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const children = JSON.parse(`{"${key}": {"left": 1, "top": 2}, "a": {"left": 0, "top": 0}}`);
      expect(editOpSchema.safeParse({ op: 'groupElements', args: { ...args, children } }).success).toBe(false);
      expect(editOpSchema.safeParse({ op: 'ungroupElement', args: { id: 'g', children } }).success).toBe(false);
    }
    // app-core cannot import core at runtime, so tie its bound to core's here
    expect(MAX_DELETE_KEYS).toBe(CORE_MAX_DELETE_KEYS);
    const keys = (n: number) => Array.from({ length: n }, (_, i) => `k${i}`);
    expect(editOpSchema.safeParse({ op: 'deleteSvgParts', args: { keys: keys(MAX_DELETE_KEYS) } }).success).toBe(true);
    expect(editOpSchema.safeParse({ op: 'deleteSvgParts', args: { keys: keys(MAX_DELETE_KEYS + 1) } }).success).toBe(false);
  });

  it('text style keys round-trip the fixture', () => {
    const op = editOpSchema.parse((fixtureJSON('talk.edit.request.setStyle-text.json') as { params: unknown }).params);
    const style = { color: '#ff2d78', textAlign: 'center', fontWeight: 700, fontStyle: 'italic', fontFamily: '"Inter Tight", sans-serif', textDecoration: null };
    expect(op).toStrictEqual({ op: 'setStyle', args: { id: 't-g', style } });
    expect(isTextFormat(style)).toBe(true);
    expect(isTextFormat(styleArgsPx({ left: 1 }))).toBe(false);
    expect(editOpTitle({ op: 'setStyle', args: { id: 'a', style: { fontWeight: '700' } } })).toBe('Bold');
    expect(editOpTitle({ op: 'setArrow', args: { id: 'a', from: { x: 0, y: 0 }, to: { x: 9, y: 9 } } })).toBe('Edit Arrow');
    expect(() => editOpSchema.parse({ op: 'setArrow', args: { id: 'a', from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, width: 0 } })).toThrow();
    expect(editOpTitle({ op: 'setStyle', args: { id: 'a', style: { color: 'red' } } })).toBe('Text Color');
    expect(editOpTitle({ op: 'setStyle', args: { id: 'a', style: { textAlign: 'left' } } })).toBe('Alignment');
    expect(editOpTitle({ op: 'setStyle', args: { id: 'a', style: styleArgsPx({ left: 1, top: 2 }) } })).toBe('Move');
    expect(editOpTitle({ op: 'insertSvgElement', args: { parent: 'need1>svg', tag: 'rect' } })).toBe('Insert Shape');
    expect(editOpTitle({ op: 'deleteSvgParts', args: { keys: ['need1>svg>rect:0', 'nl1'] } })).toBe('Delete Shapes');
  });

  it('rotate round-trips the fixture', () => {
    const op = editOpSchema.parse((fixtureJSON('talk.edit.request.setStyle-rotate.json') as { params: unknown }).params);
    expect(op).toStrictEqual({ op: 'setStyle', args: { id: 'need3', style: { rotate: 45 } } });
    expect(styleArgsSchema.parse({ rotate: '30deg' })).toStrictEqual({ rotate: '30deg' });
    expect(styleArgsSchema.parse({ rotate: null })).toStrictEqual({ rotate: null });
    expect(styleArgsSchema.safeParse({ rotate: { deg: 45 } }).success).toBe(false);
    expect(editOpTitle({ op: 'setStyle', args: { id: 'a', style: { rotate: 30 } } })).toBe('Rotate');
  });

  it('batch ops carry their title and refuse nesting', () => {
    const hold = { op: 'setHold', args: { ref: 'a.b', hold: 1 } } as const;
    const batch = editOpSchema.parse({ op: 'batch', args: { title: 'Group', ops: [hold] } });
    expect(editOpTitle(batch)).toBe('Group');
    expect(() => editOpSchema.parse({ op: 'batch', args: { title: 'Outer', ops: [batch] } })).toThrow();
    expect(() => editOpSchema.parse({ op: 'batch', args: { title: 'Empty', ops: [] } })).toThrow();
    expect(() => editOpSchema.parse({ op: 'batch', args: { title: '', ops: [hold] } })).toThrow();
    expect(() => editOpSchema.parse({ op: 'batch', args: { title: ' \t ', ops: [hold] } })).toThrow();
    expect(editOpSchema.parse({ op: 'batch', args: { title: ' Group ', ops: [hold] } })).toMatchObject({ args: { title: ' Group ' } });
  });

  it('element ops decode, carry their titles and refuse an unknown direction', () => {
    const reorder = editOpSchema.parse((fixtureJSON('talk.edit.request.reorderElement.json') as { params: unknown }).params);
    expect(reorder).toStrictEqual({ op: 'reorderElement', args: { id: 'tc-rr', to: { index: 0 }, scene: 'scenes/tools.html' } });
    expect(editOpTitle(reorder)).toBe('Arrange');
    expect(editOpTitle({ op: 'deleteElement', args: { id: 'c5-eye' } })).toBe('Delete');
    expect(() => editOpSchema.parse({ op: 'reorderElement', args: { id: 'a', to: 'top' } })).toThrow();
  });

  it('fill, border, radius, opacity and zIndex round-trip the fixture', () => {
    const op = editOpSchema.parse((fixtureJSON('talk.edit.request.setStyle-fill.json') as { params: unknown }).params);
    const style = { background: 'var(--a1)', borderColor: '#000', borderWidth: 2, borderStyle: 'solid', borderRadius: 8, opacity: 0.5, zIndex: 3 };
    expect(op).toStrictEqual({ op: 'setStyle', args: { id: 'c5-eye', style } });
    expect(editOpTitle({ op: 'setStyle', args: { id: 'a', style: { background: 'red' } } })).toBe('Fill');
    expect(editOpTitle({ op: 'setStyle', args: { id: 'a', style: { borderWidth: 1 } } })).toBe('Border');
    expect(editOpTitle({ op: 'setStyle', args: { id: 'a', style: { borderRadius: 1 } } })).toBe('Corner Radius');
    expect(editOpTitle({ op: 'setStyle', args: { id: 'a', style: { opacity: 1 } } })).toBe('Opacity');
    expect(editOpTitle({ op: 'setStyle', args: { id: 'a', style: { zIndex: 1 } } })).toBe('Arrange');
  });

  it('pasteElement is titled Paste, names its new id, and caps its html', () => {
    const paste = { op: 'pasteElement', args: { id: 'pz', root: 'c5', html: '<div></div>', dx: 20, dy: 20, made: 'claude' } } as const;
    expect(editOpTitle(editOpSchema.parse(paste))).toBe('Paste');
    expect(editOpElementId(paste)).toBe('pz');
    expect(() => editOpSchema.parse({ ...paste, args: { ...paste.args, html: 'x'.repeat(256 * 1024 + 1) } })).toThrow();
    expect(() => editOpSchema.parse({ ...paste, args: { ...paste.args, made: 'robot' } })).toThrow();
  });

  it('insertElement is titled Insert and refuses an unknown maker', () => {
    const args = { kind: 'box', root: 'c5', id: 'n1', box: { x: 1, y: 2, w: 3, h: 4 } } as const;
    expect(editOpTitle(editOpSchema.parse({ op: 'insertElement', args }))).toBe('Insert');
    expect(() => editOpSchema.parse({ op: 'insertElement', args: { ...args, made: 'robot' } })).toThrow();
    expect(() => editOpSchema.parse({ op: 'insertElement', args: { ...args, box: { x: 1, y: 2, w: 3, h: Infinity } } })).toThrow();
    const arrow = { from: { x: 200, y: 300 }, to: { x: 600, y: 300 }, head: 'both', width: 4 } as const;
    expect(editOpSchema.parse((fixtureJSON('talk.edit.request.insertElement-arrow.json') as { params: unknown }).params))
      .toStrictEqual({ op: 'insertElement', args: { kind: 'arrow', root: 'c5', id: 'c5-arrow', arrow, made: 'claude' } });
    const noBox = { kind: 'box', root: 'c5', id: 'n1' } as const;
    expect(() => editOpSchema.parse({ op: 'insertElement', args: { ...args, kind: 'arrow', arrow } })).toThrow();
    expect(() => editOpSchema.parse({ op: 'insertElement', args: { ...noBox, kind: 'arrow' } })).toThrow();
    expect(() => editOpSchema.parse({ op: 'insertElement', args: { ...args, arrow } })).toThrow();
    expect(() => editOpSchema.parse({ op: 'insertElement', args: noBox })).toThrow();
  });

  it('parse error keeps a null id', () => {
    const message = decodeMessage(fixtureText('error.parse-error.json'));
    expect(message.id).toBeUndefined();
    expect(encodeLine(message)).toContain('"id":null');
  });
});
