// Contract tests for the presets section of the protocol: every fixture in tests/rpc/presets is a
// valid message of the kind and method its name says. app-core's preset-protocol.ts decodes the same files.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PRESET_CONCURRENT, PRESET_METHOD_NAMES, PresetErrorCode, checkErrorObject, classify,
  RpcError, presetParamCheckers, presetResultCheckers, type PresetMethodName, type PresetsListResult,
} from '../src/protocol.ts';
import { PresetLibrary } from '../src/presets/library.ts';
import { PresetReader } from '../src/presets/rpc.ts';
import { RPC_FIXTURES, tempTalk } from './helpers.ts';
import { tempDir } from './theme-helpers.ts';
import { BUILTIN_PRESETS, LOWERED_FNS, expandPreset } from '@sage/core';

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
  it('check the write params', () => {
    expect(presetParamCheckers['presets.save']({ doc: 'x', replace: false })).toEqual(['params.doc: expected an object']);
    expect(presetParamCheckers['presets.save']({ doc: doc() })).toEqual(["params: missing 'replace'", 'params.replace: expected a boolean']);
    expect(presetParamCheckers['presets.import']({ text: 'x'.repeat(64 * 1024 + 1) })).toEqual(['params.text: expected at most 64 KB of text']);
    expect(presetParamCheckers['presets.import']({ path: '/tmp/x.sagepreset' })).toEqual(["params: missing 'text'", "params: unexpected 'path'", 'params.text: expected a string']);
    expect(presetParamCheckers['presets.export']({ id: 'fly-in', scope: 'disk' })).toEqual(['params.scope: bad value']);
    expect(presetResultCheckers['presets.export']({ text: '{}', filename: '../fly-in.sagepreset' })).toEqual(['result.filename: expected <id>.sagepreset']);
    expect(presetResultCheckers['presets.save']({ id: 'fly-in', scope: 'builtin', doc: doc(), path: '/p/fly-in.sagepreset' })).toEqual(['result.scope: expected library']);
  });
  it('bad results', () => {
    expect(presetResultCheckers['presets.get']({ id: 'fly-in', scope: 'builtin', doc: { ...doc(), calls: [] } })[0]).toMatch(/^result\.doc\.calls/);
    expect(presetResultCheckers['presets.get']({ id: 'fly-in', scope: 'library', doc: doc(), path: 'fly-in.sagepreset' })).toEqual(['result.path: expected an absolute .sagepreset path']);
    expect(presetResultCheckers['presets.list']({ presets: [{ id: 'x', scope: 'talk', name: 'X', category: 'wiggle', dur: 1 }], problems: [], notes: [] })).toEqual(['result.presets[0].category: bad value']);
    expect(presetResultCheckers['presets.expand']({ calls: [{ fn: 'anim', at: 0, dur: 1, kf: [{ opacity: true }], kind: 'entrance', rel: [] }], problems: [] })).toEqual(['result.calls[0].kf[0].opacity: expected numbers and strings']);
  });
  it('cap the id length so a library filename stays valid', () => {
    expect(presetParamCheckers['presets.get']({ id: 'a'.repeat(100000), scope: 'library' })).toEqual(['params.id: expected a preset id']);
    expect(presetParamCheckers['presets.get']({ id: 'a'.repeat(128), scope: 'library' })).toEqual([]);
  });
  it('couple the get result doc id and path to the result id and scope', () => {
    expect(presetResultCheckers['presets.get']({ id: 'fly-out', scope: 'builtin', doc: doc() })).toEqual(['result.doc.id: must equal result.id']);
    expect(presetResultCheckers['presets.get']({ id: 'fly-in', scope: 'talk', doc: doc(), path: '/p/fly-in.sagepreset' })).toEqual(['result.path: only for library presets']);
    expect(presetResultCheckers['presets.get']({ id: 'fly-in', scope: 'library', doc: doc() })).toEqual(['result.path: required for library presets']);
    const summary = { id: 'x', scope: 'builtin', name: 'X', category: 'entrance', dur: 1, path: '/p/x.sagepreset' };
    expect(presetResultCheckers['presets.list']({ presets: [summary], problems: [], notes: [] })).toEqual(['result.presets[0].path: only for library presets']);
  });
  it('hold expand results to what expandPreset can emit', () => {
    const call = { fn: 'anim', at: 0, dur: 1, kf: [{ offset: 0, opacity: 1 }], kind: 'entrance', rel: ['opacity'] };
    const check = (c: Record<string, unknown>) => presetResultCheckers['presets.expand']({ calls: [{ ...call, ...c }], problems: [] });
    expect(check({})).toEqual([]);
    expect(check({ at: -1 })).toEqual(['result.calls[0].at: expected seconds >= 0']);
    expect(check({ dur: 0 })).toEqual(['result.calls[0].dur: expected positive seconds']);
    expect(check({ kf: [] })).toEqual(['result.calls[0].kf: expected at least one keyframe']);
    expect(check({ rel: ['opacity', 'opacity'] })).toEqual(['result.calls[0].rel: duplicate entries']);
    expect(check({ kf: [{ background: 'red' }] })).toEqual(["result.calls[0].kf[0]: unexpected 'background'"]);
    expect(check({ kf: [{ filter: 'url(//evil)' }] })).toEqual(['result.calls[0].kf[0].filter: url() is not allowed']);
    expect(check({ sub: '</style><script>' })).toEqual(['result.calls[0].sub: expected a class suffix like " .w"']);
    expect(check({ ease: 'url(javascript:alert(1))' })).toEqual(['result.calls[0].ease: url() is not allowed']);
    for (const fn of LOWERED_FNS) expect(check({ fn })).toEqual([]);
  });
});

// The real sidecar (src/main.ts) answering presets.* with a temp library, before and after a talk opens.
type Reply = { result?: unknown; error?: { code: number; message: string; data?: { problems?: string[] } } };
const flyIn = () => BUILTIN_PRESETS.find((p) => p.id === 'fly-in')!;
const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LONG_ID = 'a'.repeat(200);
const talkDoc = (id: string, patch: Record<string, unknown>) => ({
  format: 'sage-preset/1', id, name: 'Pulse', category: 'emphasis', dur: 0.4,
  calls: [{ fn: 'anim', dur: 'dur', kf: [{ scale: 1 }, { scale: 1.1 }, { scale: 1 }] }], ...patch,
});

describe('presets.* handlers', () => {
  let proc: ChildProcessWithoutNullStreams;
  let talk: ReturnType<typeof tempTalk>;
  let lib: string;
  const pending = new Map<number, (r: Reply) => void>();
  let nextId = 1;
  const call = (method: string, params?: unknown): Promise<Reply> => {
    const id = nextId++;
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }) + '\n');
    return new Promise((r) => pending.set(id, r));
  };
  const ok = async (method: PresetMethodName, params?: unknown) => {
    const r = await call(method, params);
    expect(r.error, JSON.stringify(r.error)).toBeUndefined();
    expect(presetResultCheckers[method](r.result)).toEqual([]);
    return r.result as Record<string, unknown>;
  };
  const ids = (r: Record<string, unknown>) => (r as unknown as PresetsListResult).presets.map((p) => `${p.scope}:${p.id}`);

  beforeAll(() => {
    talk = tempTalk();
    const spine = JSON.parse(fs.readFileSync(path.join(talk.root, 'talk.json'), 'utf8'));
    fs.writeFileSync(path.join(talk.root, 'talk.json'), JSON.stringify({ ...spine, presets: { pulse: talkDoc('pulse', { made: 'claude' }) } }));
    lib = tempDir('sage-preset-lib-');
    fs.writeFileSync(path.join(lib, 'wipe-out.sagepreset'), JSON.stringify(talkDoc('wipe-out', { name: 'Wipe Out', category: 'exit' })));
    fs.writeFileSync(path.join(lib, `${LONG_ID}.sagepreset`), JSON.stringify(talkDoc(LONG_ID, {})));
    proc = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], { cwd: PKG, env: { ...process.env, SAGE_PRESET_LIBRARY: lib, SAGE_WATCH_DEBOUNCE_MS: '100' } });
    let buf = '';
    proc.stdout.on('data', (c: Buffer) => {
      buf += c.toString('utf8');
      for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
        const msg = JSON.parse(buf.slice(0, nl)) as Reply & { id?: number };
        buf = buf.slice(nl + 1);
        if (typeof msg.id === 'number') pending.get(msg.id)?.(msg);
      }
    });
  });
  afterAll(async () => {
    proc.stdin.end();
    await new Promise((r) => proc.on('exit', r));
    talk.cleanup();
    fs.rmSync(lib, { recursive: true, force: true });
  });

  it('lists built-in and library presets with no talk open', async () => {
    const r = await ok('presets.list');
    expect(ids(r)).toContain('builtin:fly-in');
    expect(ids(r).filter((x) => !x.startsWith('builtin:'))).toEqual(['library:wipe-out']);
    expect((r as unknown as PresetsListResult).presets.at(-1)!.path).toBe(path.join(fs.realpathSync(lib), 'wipe-out.sagepreset'));
    expect((r as unknown as PresetsListResult).notes).toEqual([`${LONG_ID}.sagepreset: skipped, id longer than 128 characters`]);
  });

  it('lists the talk presets once a talk is open', async () => {
    expect((await call('talk.open', { path: talk.root, watch: false })).error).toBeUndefined();
    const r = await ok('presets.list');
    expect(ids(r).filter((x) => !x.startsWith('builtin:'))).toEqual(['talk:pulse', 'library:wipe-out']);
    expect((r as unknown as PresetsListResult).presets.find((p) => p.id === 'pulse' && p.scope === 'talk')).toMatchObject({ made: 'claude', category: 'emphasis', dur: 0.4 });
  });

  it('reports a talk preset that shadows a built-in and drops a talk id over 128 characters', async () => {
    const file = path.join(talk.root, 'talk.json');
    const good = fs.readFileSync(file, 'utf8');
    const spine = JSON.parse(good);
    const extra = { 'fly-in': talkDoc('fly-in', {}), [LONG_ID]: talkDoc(LONG_ID, {}) };
    fs.writeFileSync(file, JSON.stringify({ ...spine, presets: { ...spine.presets, ...extra } }));
    try {
      const r = (await ok('presets.list')) as unknown as PresetsListResult;
      expect(ids(r as never).filter((x) => !x.startsWith('builtin:'))).toEqual(['talk:fly-in', 'talk:pulse', 'library:wipe-out']);
      expect(r.notes).toContain('presets.fly-in: shadows the built-in preset "fly-in"');
      expect(r.problems).toEqual([`presets.${LONG_ID}.id: longer than 128 characters`]);
    } finally {
      fs.writeFileSync(file, good);
    }
  });

  it('gets a preset of each scope', async () => {
    const builtin = await ok('presets.get', { id: 'fly-in', scope: 'builtin' });
    expect(builtin).toEqual({ id: 'fly-in', scope: 'builtin', doc: flyIn() });
    expect(builtin).toEqual((load('presets.get.response.json') as { result: unknown }).result);
    expect(await ok('presets.get', { id: 'pulse', scope: 'talk' })).toMatchObject({ id: 'pulse', scope: 'talk', doc: { made: 'claude' } });
    const got = await ok('presets.get', { id: 'wipe-out', scope: 'library' });
    expect(got).toMatchObject({ id: 'wipe-out', scope: 'library', doc: { name: 'Wipe Out' }, path: path.join(fs.realpathSync(lib), 'wipe-out.sagepreset') });
  });

  it('expands fly-in by id and a draft doc, as the fixtures say', async () => {
    const req = (f: string) => (load(f) as { params: unknown }).params;
    const res = (f: string) => (load(f) as { result: unknown }).result;
    const byId = await ok('presets.expand', req('presets.expand.request.json'));
    expect(byId).toEqual(res('presets.expand.response.json'));
    expect(byId).toEqual(expandPreset(flyIn(), { params: { direction: 'right', distance: 5000 }, dur: 0.8 }));
    expect(await ok('presets.expand', req('presets.expand.request.doc.json'))).toEqual(res('presets.expand.response.failed.json'));
  });

  it('answers an unknown id or an invalid doc with PresetInvalid', async () => {
    const fixture = (load('error.preset-invalid.json') as { error: unknown }).error;
    expect((await call('presets.get', { id: 'fly-nowhere', scope: 'builtin' })).error).toEqual(fixture);
    for (const params of [{ id: 'fly-nowhere', scope: 'builtin' }, { id: 'nope', scope: 'talk' }, { id: 'fly-in', scope: 'library' }, { doc: { format: 'sage-preset/1' } }]) {
      const { error } = await call('presets.expand', params);
      expect(error?.code, JSON.stringify(params)).toBe(PresetErrorCode.PresetInvalid);
      expect(error?.data?.problems?.length).toBeGreaterThan(0);
    }
  });

  it('still lists built-in and library presets while talk.json cannot be read', async () => {
    const file = path.join(talk.root, 'talk.json');
    const good = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, '{"format": "sage-talk/1", ');
    try {
      const r = await ok('presets.list');
      expect(ids(r)).toContain('builtin:fly-in');
      expect(ids(r).filter((x) => !x.startsWith('builtin:'))).toEqual(['library:wipe-out']);
      expect((r as unknown as PresetsListResult).problems[0]).toMatch(/^talk\.json: /);
      expect((await call('presets.get', { id: 'pulse', scope: 'talk' })).error?.code).toBe(PresetErrorCode.PresetInvalid);
    } finally {
      fs.writeFileSync(file, good);
    }
  });
  it('saves a preset that the list then shows, and refuses its id again without replace', async () => {
    const saved = await ok('presets.save', { doc: talkDoc('bounce', { name: 'Bounce' }), replace: false });
    expect(saved).toMatchObject({ id: 'bounce', scope: 'library', path: path.join(fs.realpathSync(lib), 'bounce.sagepreset') });
    expect(ids(await ok('presets.list'))).toContain('library:bounce');
    const again = await call('presets.save', { doc: talkDoc('bounce', {}), replace: false });
    expect(again.error?.code).toBe(PresetErrorCode.PresetInvalid);
    expect(await ok('presets.save', { doc: talkDoc('bounce', { name: 'Bounce 2' }), replace: true })).toMatchObject({ doc: { name: 'Bounce 2' } });
  });

  it('exports fly-in as the fixture says, and importing it back gives a renamed id', async () => {
    const exported = await ok('presets.export', { id: 'fly-in', scope: 'builtin' });
    expect(exported).toEqual((load('presets.export.response.json') as { result: unknown }).result);
    const imported = await ok('presets.import', { text: exported.text });
    expect(imported).toMatchObject({ id: 'fly-in-2', scope: 'library', doc: { ...flyIn(), id: 'fly-in-2' } });
    expect(ids(await ok('presets.list'))).toContain('library:fly-in-2');
  });

  it('refuses an import whose renamed id would pass 128 characters, writing nothing', async () => {
    const id = 'a'.repeat(128);
    await ok('presets.save', { doc: talkDoc(id, {}), replace: false });
    const before = fs.readdirSync(lib).sort();
    const { error } = await call('presets.import', { text: JSON.stringify(talkDoc(id, {})) });
    expect(error?.code).toBe(PresetErrorCode.PresetInvalid);
    expect(fs.readdirSync(lib).sort()).toEqual(before);
  });

  it('answers an invalid preset with PresetInvalid and over-size import text with InvalidParams', async () => {
    for (const [method, params] of [['presets.save', { doc: { format: 'sage-preset/1' }, replace: false }], ['presets.import', { text: '{"format": "sage-preset/1"}' }], ['presets.import', { text: 'not json' }], ['presets.export', { id: 'nope', scope: 'library' }]] as const) {
      const { error } = await call(method, params);
      expect(error?.code, `${method} ${JSON.stringify(params)}`).toBe(PresetErrorCode.PresetInvalid);
      expect(error?.data?.problems?.length).toBeGreaterThan(0);
    }
    expect((await call('presets.import', { text: 'x'.repeat(64 * 1024 + 1) })).error?.code).toBe(-32602);
  });
});

// PresetReader without the sidecar process: the export cap and the wrapping of refused writes.
describe('PresetReader writes', () => {
  const kf = Array.from({ length: 32 }, () => ({ opacity: 1, translate: `${'0px '.repeat(60)}0px` }));
  const big = talkDoc('big', { calls: Array.from({ length: 8 }, () => ({ fn: 'anim', dur: 'dur', kf })) });
  const reader = (dir: string) => new PresetReader(new PresetLibrary({ library: dir }), async () => ({ big }));
  const refusal = async (run: () => unknown) => {
    try { await run(); } catch (e) { return e as RpcError; }
    throw new Error('expected a refusal');
  };

  it('refuses to export a talk preset over 64 KB', async () => {
    const e = await refusal(() => reader(tempDir('sage-preset-lib-')).exportText({ id: 'big', scope: 'talk' }));
    expect(e.code).toBe(PresetErrorCode.PresetInvalid);
    expect((e.data as { problems: string[] }).problems).toEqual(['id: the preset is larger than 64 KB']);
  });

  it('names params.text when import text is not JSON', async () => {
    const e = await refusal(() => reader(tempDir('sage-preset-lib-')).importText({ text: 'not json' }));
    expect(e.code).toBe(PresetErrorCode.PresetInvalid);
    expect((e.data as { problems: string[] }).problems[0]).toMatch(/^text: /);
  });

  it('answers a library fs failure with PresetInvalid', async () => {
    const dir = tempDir('sage-preset-lib-');
    fs.mkdirSync(path.join(dir, 'pulse.sagepreset'));
    const e = await refusal(() => reader(dir).save({ doc: talkDoc('pulse', {}), replace: true }));
    expect(e.code).toBe(PresetErrorCode.PresetInvalid);
    expect((e.data as { problems: string[] }).problems[0]).toMatch(/^library: /);
  });
});
