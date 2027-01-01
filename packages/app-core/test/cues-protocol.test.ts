// tests/rpc/motion/*.json, the same files packages/sidecar/test/motion-protocol.test.ts checks:
// each payload must round-trip through its typed schema.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as C from '../src/cues-protocol.ts';
import { decodeMessage } from '../src/rpc.ts';
import { SidecarClient } from '../src/sidecar-client.ts';
import { FakeTransport } from './support/fake-transport.ts';
import { fixtureText, rpcDir } from './support/fixtures.ts';

const dir = join(rpcDir, 'motion');
const message = (name: string) => decodeMessage(fixtureText(name, dir));
const fixtureResult = () => message('talk.cues.response.json').result as { cues: Record<string, unknown>[] };

describe('cues protocol', () => {
  it('decodes the motion response fixture', () => {
    const result = fixtureResult();
    const decoded = C.cuesResultSchema.parse(result);
    expect(decoded).toStrictEqual(result);
    expect(decoded.cues.length).toBeGreaterThan(0);
    expect(decoded.digests['beats/tools.js']).toMatch(/^[0-9a-f]{64}$/);
    const params = message('talk.cues.request.json').params;
    expect(C.cuesParamsSchema.parse(params)).toStrictEqual(params);
  });

  it('rejects a malformed cue', () => {
    const result = fixtureResult();
    const withCue = (cue: Record<string, unknown>) => ({ ...result, cues: [cue] });
    const first = result.cues[0]!;
    expect(() => C.cuesResultSchema.parse(withCue({ ...first, origin: 'css' }))).toThrow();
    expect(() => C.cuesResultSchema.parse(withCue({ ...first, lock: 'sometimes' }))).toThrow();
    expect(() => C.cuesResultSchema.parse(withCue({ ...first, range: [5] }))).toThrow();
    const { targets: _targets, ...noTargets } = first;
    expect(() => C.cuesResultSchema.parse(withCue(noTargets))).toThrow();
    expect(() => C.cuesResultSchema.parse({ ...result, digests: { 'beats/tools.js': 'nope' } })).toThrow();
    const js = result.cues.find((c) => c.origin === 'js')!;
    const { file: _file, ...jsNoFile } = js;
    expect(() => C.cuesResultSchema.parse(withCue(jsNoFile))).toThrow(/JS rows need key, file and range/);
    expect(() => C.cuesResultSchema.parse(withCue({ ...js, build: 0 }))).toThrow(/only build rows/);
    const asBuild: Record<string, unknown> = { ...js, origin: 'build', build: 0 };
    expect(() => C.cuesResultSchema.parse(withCue(asBuild))).toThrow(/build rows carry no key, file or range/);
    const { key: _k, file: _f, range: _r, ...bare } = asBuild;
    expect(C.cuesResultSchema.parse(withCue(bare)).cues).toHaveLength(1);
    const { build: _b, ...noStep } = bare;
    expect(() => C.cuesResultSchema.parse(withCue(noStep))).toThrow(/build rows need a step index/);
    expect(() => C.cuesResultSchema.parse({ ...result, digests: {} })).toThrow(/no digest for 'beats\/tools.js'/);
  });

  it('rejects paths that are not talk-relative', () => {
    const result = fixtureResult() as { cues: Record<string, unknown>[]; digests: Record<string, string> };
    const js = result.cues.find((c) => c.origin === 'js')!;
    const hex = 'a'.repeat(64);
    const parse = (cue: Record<string, unknown>, digests: Record<string, string> = result.digests) =>
      C.cuesResultSchema.parse({ cues: [cue], digests });
    const bad = /expected a talk-relative path/;
    expect(() => parse({ ...js, file: '../../etc/passwd' }, { '../../etc/passwd': hex })).toThrow(bad);
    expect(() => parse({ ...js, file: '/abs.js' }, { '/abs.js': hex })).toThrow(bad);
    expect(() => parse({ ...js, loc: { file: '/abs', line: 1, col: 1 } })).toThrow(bad);
    expect(() => parse({ ...js, beatLoc: { file: 'a/../../b', line: 1, col: 1 } })).toThrow(bad);
    expect(() => parse(js, { ...result.digests, '': hex })).toThrow(bad);
  });

  it('sends talk.cues through a fake client and decodes the rows', async () => {
    const f = new FakeTransport();
    f.onRequest = (req) => [{ ...message('talk.cues.response.json'), id: req.id! }];
    const client = new SidecarClient({ transport: () => f });
    client.start();
    const result = await C.cues(client, { ref: 'tools.rr' });
    expect(f.sent.at(-1)?.method).toBe(C.Method.cues);
    expect(f.sent.at(-1)?.params).toStrictEqual({ ref: 'tools.rr' });
    expect(result.cues.every((c) => c.beat === 'tools.rr')).toBe(true);
  });
});
