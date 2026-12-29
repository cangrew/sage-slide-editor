// tests/rpc/themes/*.json, the same files packages/sidecar/test/themes-protocol.test.ts checks:
// each payload must round-trip through its typed schema. The built-in themes' theme.json files
// must decode too (port of ThemeProtocolTests.swift).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { decodeMessage, encodeLine, response, errorResponse } from '../src/rpc.ts';
import { jsonValue, type JSONValue } from '../src/json.ts';
import { SidecarError } from '../src/sidecar-client.ts';
import * as T from '../src/theme-protocol.ts';
import { FakeFactory, scriptedSidecar } from './support/fake-transport.ts';
import { fixtureNames, fixtureText, parseFixtureName, repoRoot, rpcDir } from './support/fixtures.ts';

const dir = join(rpcDir, 'themes');
const names = fixtureNames(dir);

function roundTrip(value: JSONValue | undefined, schema: z.ZodType) {
  expect(value).toBeDefined();
  expect(schema.parse(value)).toStrictEqual(value);
}

const requestSchemas: Record<string, z.ZodType> = {
  [T.ThemeMethod.validate]: T.validateParamsSchema,
  [T.ThemeMethod.save]: T.saveParamsSchema,
  [T.ThemeMethod.apply]: T.applyParamsSchema,
  [T.ThemeMethod.extract]: T.extractParamsSchema,
  [T.ThemeMethod.searchFonts]: T.fontsSearchParamsSchema,
  [T.ThemeMethod.addFont]: T.fontsAddParamsSchema,
};
const resultSchemas: Record<string, z.ZodType> = {
  [T.ThemeMethod.validate]: T.validateResultSchema,
  [T.ThemeMethod.save]: T.saveResultSchema,
  [T.ThemeMethod.apply]: T.applyResultSchema,
  [T.ThemeMethod.extract]: T.extractResultSchema,
  [T.ThemeMethod.searchFonts]: T.fontsSearchResultSchema,
  [T.ThemeMethod.addFont]: T.fontsAddResultSchema,
  [T.ThemeMethod.listFonts]: T.fontsListResultSchema,
};

describe('theme fixtures', () => {
  it('are present', () => {
    expect(names.length).toBeGreaterThanOrEqual(16);
  });

  it.each(names)('%s round-trips through RPCMessage and its typed schema', (name) => {
    const raw = fixtureText(name, dir);
    const original = JSON.parse(raw) as unknown;
    const message = decodeMessage(raw);
    expect(JSON.parse(encodeLine(message))).toStrictEqual(original);
    const parsed = parseFixtureName(name);
    expect(parsed, name).toBeDefined();
    const { method, kind } = parsed!;
    if (kind === 'request') {
      if (method === T.ThemeMethod.listFonts) expect(message.params).toBeUndefined();
      else if (method === T.ThemeMethod.extract && message.params === undefined) return;
      else roundTrip(message.params, requestSchemas[method]!);
    } else if (kind === 'response') {
      roundTrip(message.result, resultSchemas[method]!);
    } else if (kind === 'error') {
      expect(message.error, `${name} is not an error`).toBeDefined();
      expect(T.ThemeErrorCode.all, `${name}: code ${message.error!.code}`).toContain(message.error!.code);
    } else {
      expect.fail(`no typed schema for ${kind} ${method}`);
    }
  });

  it('covers every method and error code', () => {
    const parsed = names.map(parseFixtureName).filter((p) => p !== undefined);
    for (const m of T.ThemeMethod.all) {
      expect(parsed.some((p) => p.method === m && p.kind === 'request'), `${m} request`).toBe(true);
      expect(parsed.some((p) => p.method === m && p.kind === 'response'), `${m} response`).toBe(true);
    }
    const codes = new Set(
      names.filter((n) => n.startsWith('error.')).map((n) => decodeMessage(fixtureText(n, dir)).error!.code),
    );
    expect([...codes].sort()).toEqual([...T.ThemeErrorCode.all].sort());
  });
});

describe('built-in themes', () => {
  const builtins = join(repoRoot, 'skill/academic-talk-film/assets/themes');

  it('decode and round-trip', () => {
    const found = readdirSync(builtins).filter((n) => n.endsWith('.talktheme')).sort();
    expect(found).toEqual(['contrast.talktheme', 'paper.talktheme', 'sage.talktheme', 'slate.talktheme']);
    for (const n of found) {
      const original = JSON.parse(readFileSync(join(builtins, n, 'theme.json'), 'utf8')) as JSONValue;
      const theme = T.themeSchema.parse(original);
      expect(theme.format).toBe(T.THEME_FORMAT);
      expect(`${theme.id}.talktheme`).toBe(n);
      expect(theme, `${n} round-trips`).toStrictEqual(original);
    }
  });
});

describe('theme values', () => {
  it('knows the standard type scale and font info helpers', () => {
    expect(T.STANDARD_TYPE_SCALE).toStrictEqual({ xl: 124, l: 92, m: 62, s: 40, sub: 34, cap: 26, eyebrow: 28, headingWeight: 700, headingTracking: 1 });
    const lora = T.fontInfo({ id: 'lora', family: 'Lora', category: 'serif', weights: [400], styles: ['normal', 'italic'] });
    expect(T.fontHasItalic(lora)).toBe(true);
    const plain = T.fontInfo({ id: 'a', family: 'A', category: 'serif', weights: [400] });
    expect(plain).toStrictEqual({ id: 'a', family: 'A', category: 'serif', weights: [400], styles: ['normal'], subsets: ['latin'], defSubset: 'latin', variable: false, license: 'OFL-1.1' });
    expect(T.fontHasItalic(plain)).toBe(false);
  });

  it('rejects a theme that is not a theme', () => {
    expect(T.themeSchema.safeParse({ format: 'sage-theme/1' }).success).toBe(false);
    expect(jsonValue.safeParse({}).success).toBe(true);
  });
});

describe('ThemeService over the client', () => {
  const themeJSON = JSON.parse(fixtureText('theme.apply.response.json', dir)) as { result: { theme: JSONValue } };
  const editJSON = (JSON.parse(fixtureText('theme.apply.response.json', dir)) as { result: { edit: JSONValue } }).result.edit;

  function client(method: string, result: JSONValue) {
    const seen: { method: string; params: unknown; timeoutMs: number | undefined }[] = [];
    const c = {
      call: async <R>(m: string, schema: z.ZodType<R>, params?: unknown, options?: { timeoutMs?: number }) => {
        seen.push({ method: m, params, timeoutMs: options?.timeoutMs });
        expect(m).toBe(method);
        return schema.parse(result);
      },
    };
    return { c, seen };
  }

  it('sends each method with its timeout', async () => {
    const theme = themeJSON.result.theme;
    const cases: [string, (s: T.ThemeService) => Promise<unknown>, JSONValue, number | undefined][] = [
      ['theme.validate', (s) => s.validateTheme({ path: '/a.talktheme' }), { ok: true, problems: [], missingFonts: [] }, undefined],
      ['theme.save', (s) => s.saveTheme({ path: '/a.talktheme', theme: T.themeSchema.parse(theme) }), { path: '/a.talktheme', theme, fonts: [] }, 180_000],
      ['theme.apply', (s) => s.applyTheme({ path: '/a.talktheme' }), { theme, fonts: [], edit: editJSON }, 180_000],
      ['theme.extract', (s) => s.extractTheme({ name: 'x' }), { theme, fonts: [] }, 180_000],
      ['fonts.search', (s) => s.searchFonts({ query: 'lo' }), { fonts: [], catalog: 'cache' }, 60_000],
      ['fonts.add', (s) => s.addFont({ id: 'lora' }), { family: 'Lora', fontFamily: 'Lora, serif', files: [], edit: editJSON }, 120_000],
      ['fonts.list', (s) => s.listFonts(), { fonts: [] }, undefined],
    ];
    for (const [method, run, result, timeoutMs] of cases) {
      const { c, seen } = client(method, result);
      await run(T.themeService(c));
      expect(seen).toHaveLength(1);
      expect(seen[0]!.timeoutMs).toBe(timeoutMs);
    }
  });

  it('reports a bad result from a real client as badResult', async () => {
    const { SidecarClient } = await import('../src/sidecar-client.ts');
    const factory = new FakeFactory((t) => {
      t.onRequest = (m) => (m.method === 'theme.validate' ? [response(m.id!, { nope: 1 })] : m.method === 'fonts.add' ? [errorResponse(m.id, { code: T.ThemeErrorCode.fontFailed, message: 'no latin 100', data: { code: 'variant' } })] : scriptedSidecar(m));
    });
    const sc = new SidecarClient({ transport: factory.make });
    sc.start();
    const svc = T.themeService(sc);
    await expect(svc.validateTheme({ path: '/x.talktheme' })).rejects.toBeInstanceOf(SidecarError);
    await expect(svc.addFont({ id: 'lora' })).rejects.toMatchObject({ rpcError: { code: -32031 } });
  });
});
