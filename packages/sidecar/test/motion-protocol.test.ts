// Contract tests for the motion section of the protocol: every fixture in tests/rpc/motion is a
// valid message of the kind and method its name says. The group has no Swift client.
import fs from 'node:fs';
import path from 'node:path';
import type { TalkCue } from '@sage/core';
import { describe, expect, it } from 'vitest';
import {
  MOTION_METHOD_NAMES, classify, motionParamCheckers, motionResultCheckers,
  type Cue, type CuesResult, type MotionMethodName,
} from '../src/protocol.ts';
import { RPC_FIXTURES } from './helpers.ts';

function parseFixtureName(file: string) {
  const tokens = path.basename(file, '.json').split('.');
  const k = tokens.findIndex((t) => ['request', 'response', 'notification', 'error'].includes(t));
  return { method: tokens.slice(0, k).join('.'), kind: tokens[k] };
}

const DIR = path.join(RPC_FIXTURES, 'motion');
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
const load = (f: string): unknown => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));

// The core's rows are the wire's cues: assignable, and with the same keys both ways.
const asCue = (c: TalkCue): Cue => c;
type SameKeys<A, B> = [Exclude<keyof A, keyof B>, Exclude<keyof B, keyof A>] extends [never, never] ? true : false;
const sameKeys: SameKeys<TalkCue, Cue> = true;

describe('tests/rpc/motion fixtures', () => {
  it.each(files)('%s', (f) => {
    const { method, kind } = parseFixtureName(f);
    const c = classify(load(f));
    expect(c.type, `${f} envelope`).toBe(kind);
    if (c.type === 'request') {
      expect(c.msg.method).toBe(method);
      expect(motionParamCheckers[method as MotionMethodName](c.msg.params)).toEqual([]);
    } else if (c.type === 'response') {
      expect(motionResultCheckers[method as MotionMethodName](c.msg.result)).toEqual([]);
    } else throw new Error(`${f}: ${c.type}`);
  });

  it('cover every motion method with a request and a response', () => {
    const seen = files.map(parseFixtureName);
    for (const m of MOTION_METHOD_NAMES) {
      expect(seen, `${m} request`).toContainEqual({ method: m, kind: 'request' });
      expect(seen, `${m} response`).toContainEqual({ method: m, kind: 'response' });
    }
    expect(asCue).toBeTypeOf('function');
    expect(sameKeys).toBe(true);
  });
});

describe('talk.cues checkers', () => {
  const result = (load('talk.cues.response.json') as { result: CuesResult }).result;
  const eye = result.cues.find((c) => c.sel === '#c5-eye')!;

  it('accepts no params, a ref and a target', () => {
    expect(motionParamCheckers['talk.cues'](undefined)).toEqual([]);
    expect(motionParamCheckers['talk.cues']({ ref: 'tools.rr', target: '#c5-eye' })).toEqual([]);
  });

  it('rejects a non-string ref and an unexpected key', () => {
    expect(motionParamCheckers['talk.cues']({ ref: 3 })).toEqual(['params.ref: expected a string']);
    expect(motionParamCheckers['talk.cues']({ ref: 'tools.rr', beat: 'x' })).toEqual(["params: unexpected 'beat'"]);
  });

  it('rejects a cue missing editable', () => {
    const { editable: _, ...noEditable } = eye;
    expect(motionResultCheckers['talk.cues']({ ...result, cues: [noEditable] }))
      .toEqual(["result.cues[0]: missing 'editable'", 'result.cues[0].editable: expected an array']);
  });

  it('rejects a bad lock, a JS row without its key and a non-hex digest', () => {
    const { key: _, ...noKey } = eye;
    expect(motionResultCheckers['talk.cues']({ cues: [{ ...eye, lock: 'maybe' }, noKey], digests: { 'beats/tools.js': 'x' } })).toEqual([
      'result.cues[0].lock: bad value',
      'result.cues[1]: JS rows need key, file and range',
      "result.digests['beats/tools.js']: expected a sha256 hex digest",
    ]);
  });

  it('rejects a JS row whose file has no digest', () => {
    expect(motionResultCheckers['talk.cues']({ cues: [eye], digests: {} }))
      .toEqual(["result.cues[0].file: no digest for 'beats/tools.js'"]);
  });

  it('rejects rows carrying the other origin\'s fields', () => {
    const build = JSON.parse(JSON.stringify({ ...eye, origin: 'build', build: 0 })) as unknown;
    expect(motionResultCheckers['talk.cues']({ ...result, cues: [{ ...eye, build: 3 }, build] })).toEqual([
      'result.cues[0].build: only build rows carry a step index',
      'result.cues[1]: build rows carry no key, file or range',
    ]);
  });

  it('accepts a build row with its step index', () => {
    const build = { ...eye, origin: 'build', build: 0, key: undefined, file: undefined, range: undefined };
    const wire = JSON.parse(JSON.stringify(build)) as unknown;
    expect(motionResultCheckers['talk.cues']({ cues: [wire], digests: {} })).toEqual([]);
  });
});
