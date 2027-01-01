// Contract tests for the presets section of the protocol: every fixture in tests/rpc/presets is a
// valid message of the kind and method its name says. app-core's preset-protocol.ts decodes the same files.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PRESET_CONCURRENT, PRESET_METHOD_NAMES, PresetErrorCode, checkErrorObject, classify,
  presetParamCheckers, presetResultCheckers, type PresetMethodName,
} from '../src/protocol.ts';
import { RPC_FIXTURES } from './helpers.ts';

function parseFixtureName(file: string) {
  const tokens = path.basename(file, '.json').split('.');
  const k = tokens.findIndex((t) => ['request', 'response', 'error'].includes(t));
  return { method: tokens.slice(0, k).join('.'), kind: tokens[k] };
}

const DIR = path.join(RPC_FIXTURES, 'presets');
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
const load = (f: string): unknown => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const doc = () => (load('presets.get.response.json') as { result: { doc: Record<string, unknown> } }).result.doc;

describe('tests/rpc/presets fixtures', () => {
  it.each(files)('%s', (f) => {
    const { method, kind } = parseFixtureName(f);
    const c = classify(load(f));
    expect(c.type, `${f} envelope`).toBe(kind);
    if (c.type === 'request') {
      expect(c.msg.method).toBe(method);
      expect(presetParamCheckers[method as PresetMethodName](c.msg.params)).toEqual([]);
    } else if (c.type === 'response') {
      expect(presetResultCheckers[method as PresetMethodName](c.msg.result)).toEqual([]);
    } else if (c.type === 'error') {
      expect(checkErrorObject(c.msg.error)).toEqual([]);
      expect(Object.values(PresetErrorCode)).toContain(c.msg.error.code);
    } else throw new Error(`${f}: ${c.type}`);
  });

  it('cover every presets method and error code', () => {
    const seen = files.map(parseFixtureName);
    for (const m of PRESET_METHOD_NAMES) {
      expect(seen, `${m} request`).toContainEqual({ method: m, kind: 'request' });
      expect(seen, `${m} response`).toContainEqual({ method: m, kind: 'response' });
    }
    const codes = files.filter((f) => f.startsWith('error.')).map((f) => (load(f) as { error: { code: number } }).error.code);
    expect(new Set(codes)).toEqual(new Set(Object.values(PresetErrorCode)));
    expect(PresetErrorCode.PresetInvalid).toBe(-32040);
    expect(PRESET_CONCURRENT.every((m) => PRESET_METHOD_NAMES.includes(m))).toBe(true);
  });
});

describe('presets validators reject drift', () => {
  it('bad params give InvalidParams problems', () => {
    expect(presetParamCheckers['presets.list']({ scope: 'talk' })).toEqual(["params: unexpected 'scope'"]);
    expect(presetParamCheckers['presets.get']({ id: 'fly-in' })).toEqual(["params: missing 'scope'", 'params.scope: bad value']);
    expect(presetParamCheckers['presets.get']({ id: 'Fly In', scope: 'builtin' })).toEqual(['params.id: expected a preset id']);
    expect(presetParamCheckers['presets.get']({ id: 'fly-in', scope: 'disk' })).toEqual(['params.scope: bad value']);
    expect(presetParamCheckers['presets.expand']({ id: 'fly-in', scope: 'talk', doc: doc() })).toEqual(['params: expected exactly one of id, doc']);
    expect(presetParamCheckers['presets.expand']({ id: 'fly-in' })).toEqual(['params.scope: bad value']);
    expect(presetParamCheckers['presets.expand']({ doc: 'fly-in' })).toEqual(['params.doc: expected an object']);
    expect(presetParamCheckers['presets.expand']({ id: 'fly-in', scope: 'builtin', params: [1] })).toEqual(['params.params: expected an object']);
    expect(presetParamCheckers['presets.expand']({ id: 'fly-in', scope: 'builtin', dur: 0 })).toEqual(['params.dur: expected seconds in (0, 60]']);
  });
  it('bad results', () => {
    expect(presetResultCheckers['presets.get']({ id: 'fly-in', scope: 'builtin', doc: { ...doc(), calls: [] } })[0]).toMatch(/^result\.doc\.calls/);
    expect(presetResultCheckers['presets.get']({ id: 'fly-in', scope: 'library', doc: doc(), path: 'fly-in.sagepreset' })).toEqual(['result.path: expected an absolute .sagepreset path']);
    expect(presetResultCheckers['presets.list']({ presets: [{ id: 'x', scope: 'talk', name: 'X', category: 'wiggle', dur: 1 }], problems: [], notes: [] })).toEqual(['result.presets[0].category: bad value']);
    expect(presetResultCheckers['presets.expand']({ calls: [{ fn: 'anim', at: 0, dur: 1, kf: [{ opacity: true }], kind: 'entrance', rel: [] }], problems: [] })).toEqual(['result.calls[0].kf[0]: expected numbers and strings']);
  });
});
