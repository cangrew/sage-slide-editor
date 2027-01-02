// tests/rpc/presets/*.json, the same files packages/sidecar/test/presets-protocol.test.ts checks:
// each read payload must round-trip through its typed schema.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { decodeMessage, encodeLine } from '../src/rpc.ts';
import type { JSONValue } from '../src/json.ts';
import * as P from '../src/preset-protocol.ts';
import { fixtureJSON, fixtureNames, fixtureText, parseFixtureName, rpcDir } from './support/fixtures.ts';

const dir = join(rpcDir, 'presets');
// The write methods (presets.save, import, export) have no app-core schemas yet: only reads and errors are checked.
const isRead = (name: string) => {
  const method = parseFixtureName(name)?.method;
  return !method || (P.PresetMethod.all as readonly string[]).includes(method);
};
const names = fixtureNames(dir).filter(isRead);

const requestSchemas: Record<string, z.ZodType> = {
  [P.PresetMethod.get]: P.getParamsSchema,
  [P.PresetMethod.expand]: P.expandParamsSchema,
  [P.PresetMethod.save]: P.saveParamsSchema,
  [P.PresetMethod.import]: P.importParamsSchema,
  [P.PresetMethod.export]: P.exportParamsSchema,
};
const resultSchemas: Record<string, z.ZodType> = {
  [P.PresetMethod.list]: P.listResultSchema,
  [P.PresetMethod.get]: P.getResultSchema,
  [P.PresetMethod.expand]: P.expandResultSchema,
  [P.PresetMethod.save]: P.writeResultSchema,
  [P.PresetMethod.import]: P.writeResultSchema,
  [P.PresetMethod.export]: P.exportResultSchema,
};

describe('preset fixtures', () => {
  it('are present', () => {
    expect(names.length).toBeGreaterThanOrEqual(15);
  });

  it.each(names)('%s round-trips through RPCMessage and its typed schema', (name) => {
    const raw = fixtureText(name, dir);
    const message = decodeMessage(raw);
    expect(JSON.parse(encodeLine(message))).toStrictEqual(JSON.parse(raw));
    const { method, kind } = parseFixtureName(name)!;
    if (kind === 'request' && method === P.PresetMethod.list) {
      expect(message.params).toBeUndefined();
    } else if (kind === 'request' || kind === 'response') {
      const value = kind === 'request' ? message.params : message.result;
      const schema = (kind === 'request' ? requestSchemas : resultSchemas)[method];
      expect(schema, `${kind} ${method}`).toBeDefined();
      expect(schema!.parse(value)).toStrictEqual(value);
    } else {
      expect(kind).toBe('error');
      expect(P.PresetErrorCode.all).toContain(message.error!.code);
      expect(z.object({ problems: z.array(z.string()) }).strict().parse(message.error!.data)).toStrictEqual(message.error!.data);
    }
  });

  it('covers every read and write method', () => {
    const parsed = names.map(parseFixtureName);
    for (const m of P.PresetMethod.all) {
      expect(parsed.some((p) => p?.method === m && p.kind === 'request'), `${m} request`).toBe(true);
      expect(parsed.some((p) => p?.method === m && p.kind === 'response'), `${m} response`).toBe(true);
    }
  });

  it('rejects a result that is not a preset result', () => {
    expect(P.listResultSchema.safeParse({ presets: [{ id: 'x', scope: 'elsewhere' }], problems: [], notes: [] }).success).toBe(false);
    expect(P.getResultSchema.safeParse({ id: 'x', scope: 'builtin', doc: { format: 'sage-preset/2' } }).success).toBe(false);
    expect(P.expandResultSchema.safeParse({ problems: [] }).success).toBe(false);
    const written = (fixtureJSON('presets.save.response.json', dir) as { result: Record<string, unknown> }).result;
    expect(P.writeResultSchema.safeParse({ ...written, scope: 'builtin' }).success).toBe(false);
    expect(P.exportResultSchema.safeParse({ text: '{}' }).success).toBe(false);
  });

  it('rejects a written doc whose id is not the result id', () => {
    const written = (fixtureJSON('presets.save.response.json', dir) as { result: { id: string; doc: object } }).result;
    expect(P.writeResultSchema.safeParse({ ...written, id: `${written.id}-2` }).success).toBe(false);
  });

  it('rejects an export result with a bad filename or oversized text', () => {
    const ok = { text: '{}', filename: 'fly-in.sagepreset' };
    expect(P.exportResultSchema.safeParse(ok).success).toBe(true);
    for (const filename of ['../../../.config/autostart/x.desktop', '../x.sagepreset', 'a/b.sagepreset', 'Fly.sagepreset', '.sagepreset', `${'a'.repeat(129)}.sagepreset`]) {
      expect(P.exportResultSchema.safeParse({ ...ok, filename }).success, filename).toBe(false);
    }
    expect(P.exportResultSchema.safeParse({ ...ok, text: 'a'.repeat(P.MAX_PRESET_TEXT + 1) }).success).toBe(false);
  });

  it('shares its limits with the sidecar', async () => {
    const S = await import('../../sidecar/src/protocol.ts');
    const { PRESET_ID } = await import('../../core/src/presets/schema.ts');
    expect([P.MAX_PRESET_TEXT, P.MAX_PRESET_ID]).toStrictEqual([S.MAX_PRESET_TEXT, S.MAX_PRESET_ID]);
    expect(P.PRESET_ID.source).toBe(PRESET_ID.source);
  });

  it('caps import text at 64 KB of UTF-8', () => {
    expect(P.importParamsSchema.safeParse({ text: 'a'.repeat(P.MAX_PRESET_TEXT) }).success).toBe(true);
    expect(P.importParamsSchema.safeParse({ text: 'a'.repeat(P.MAX_PRESET_TEXT + 1) }).success).toBe(false);
    expect(P.importParamsSchema.safeParse({ text: '\u00e9'.repeat(P.MAX_PRESET_TEXT / 2 + 1) }).success).toBe(false);
    expect(P.importParamsSchema.safeParse({ path: '/tmp/x.sagepreset' }).success).toBe(false);
  });
});

describe('PresetService over a mock client', () => {
  const result = (name: string) => (fixtureJSON(name, dir) as { result: JSONValue }).result;

  function client(method: string, reply: JSONValue) {
    const seen: { method: string; params: unknown }[] = [];
    const c = {
      call: async <R>(m: string, schema: z.ZodType<R>, params?: unknown) => {
        seen.push({ method: m, params });
        expect(m).toBe(method);
        return schema.parse(reply);
      },
    };
    return { c, seen };
  }

  it('sends each read method with its params and decodes the result', async () => {
    const cases: [string, (s: P.PresetService) => Promise<unknown>, unknown, JSONValue][] = [
      ['presets.list', (s) => s.listPresets(), undefined, result('presets.list.response.json')],
      ['presets.get', (s) => s.getPreset({ id: 'fly-in', scope: 'builtin' }), { id: 'fly-in', scope: 'builtin' }, result('presets.get.response.json')],
      ['presets.expand', (s) => s.expandPreset({ id: 'fly-in', scope: 'builtin', dur: 0.8 }), { id: 'fly-in', scope: 'builtin', dur: 0.8 }, result('presets.expand.response.json')],
    ];
    for (const [method, run, params, reply] of cases) {
      const { c, seen } = client(method, reply);
      await expect(run(P.presetService(c))).resolves.toStrictEqual(reply);
      expect(seen).toStrictEqual([{ method, params }]);
    }
  });

  it('sends each write method with its params and decodes the result', async () => {
    const params = (name: string) => (fixtureJSON(name, dir) as { params: JSONValue }).params;
    const save = P.saveParamsSchema.parse(params('presets.save.request.json'));
    const imported = P.importParamsSchema.parse(params('presets.import.request.json'));
    const cases: [string, (s: P.PresetService) => Promise<unknown>, unknown, JSONValue][] = [
      ['presets.save', (s) => s.savePreset(save), save, result('presets.save.response.json')],
      ['presets.import', (s) => s.importPreset(imported), imported, result('presets.import.response.json')],
      ['presets.export', (s) => s.exportPreset({ id: 'fly-in', scope: 'builtin' }), { id: 'fly-in', scope: 'builtin' }, result('presets.export.response.json')],
    ];
    for (const [method, run, sent, reply] of cases) {
      const { c, seen } = client(method, reply);
      await expect(run(P.presetService(c))).resolves.toStrictEqual(reply);
      expect(seen).toStrictEqual([{ method, params: sent }]);
    }
  });

  it('rejects a result that does not decode', async () => {
    const { c } = client('presets.list', { presets: 'none' });
    await expect(P.presetService(c).listPresets()).rejects.toThrow();
  });
});
