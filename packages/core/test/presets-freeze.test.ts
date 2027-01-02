// The freeze lock: every shipped built-in id is pinned to the sha256 of its canonical JSON, so a
// shipped preset can never change or vanish. New ids pass until they are added to the lock.
// To lock new ids, run `UPDATE_LOCK=1 pnpm --filter @sage/core test presets-freeze`: it appends
// the pins of unlocked ids and never rewrites an existing pin.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import lock from '../src/presets/builtin/builtin.lock.json' with { type: 'json' };
import emphasis from '../src/presets/builtin/emphasis.json' with { type: 'json' };
import entrance from '../src/presets/builtin/entrance.json' with { type: 'json' };
import exit from '../src/presets/builtin/exit.json' with { type: 'json' };
import path from '../src/presets/builtin/path.json' with { type: 'json' };
import { BUILTIN_PRESETS, expandPreset, type Preset } from '../src/index.ts';

type Doc = { id: string; [key: string]: unknown };
const SHIPPED: readonly Doc[] = [...entrance, ...emphasis, ...exit, ...path];

/** JSON with object keys sorted at every level, so formatting and key order never change a hash. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const entries = Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`);
  return `{${entries.join(',')}}`;
}

const digest = (doc: Doc) => createHash('sha256').update(canonical(doc)).digest('hex');

/** Why the docs break the lock: a locked id that is missing or whose document changed. */
function lockProblems(pins: Readonly<Record<string, string>>, docs: readonly Doc[]): string[] {
  const byId = new Map(docs.map(d => [d.id, d]));
  return Object.entries(pins).flatMap(([id, sha]) => {
    const doc = byId.get(id);
    if (!doc) return [`${id}: a locked built-in is missing`];
    return digest(doc) === sha ? [] : [`${id}: changed since it was locked`];
  });
}

/** The lock with a pin appended for every shipped id it does not have yet; existing pins stay. */
const withNewPins = (pins: Readonly<Record<string, string>>, docs: readonly Doc[]): Record<string, string> =>
  ({ ...pins, ...Object.fromEntries(docs.filter(d => !(d.id in pins)).map(d => [d.id, digest(d)])) });

if (process.env.UPDATE_LOCK === '1') {
  const file = new URL('../src/presets/builtin/builtin.lock.json', import.meta.url);
  writeFileSync(file, `${JSON.stringify(withNewPins(lock, SHIPPED), null, 2)}\n`);
}

const translateOnly = (p: Preset, params: Record<string, unknown>) => {
  const r = expandPreset(p, { params });
  expect(r.problems, `${p.id} ${JSON.stringify(params)}`).toEqual([]);
  const props = new Set(r.calls!.flatMap(c => c.kf.flatMap(k => Object.keys(k))));
  props.delete('offset');
  expect([...props], p.id).toEqual(['translate']);
};

describe('builtin.lock.json', () => {
  it('every locked id is shipped unchanged, in catalog order', () => {
    expect(lockProblems(lock, SHIPPED)).toEqual([]);
    expect(SHIPPED.map(d => d.id).filter(id => id in lock)).toEqual(Object.keys(lock));
  });

  it('fails when a locked preset changes', () => {
    const changed = SHIPPED.map(d => (d.id === 'fly-in' ? { ...d, dur: 0.7 } : d));
    expect(lockProblems(lock, changed)).toEqual(['fly-in: changed since it was locked']);
  });

  it('fails when a locked id disappears or is renamed', () => {
    expect(lockProblems(lock, SHIPPED.filter(d => d.id !== 'fade'))).toEqual(['fade: a locked built-in is missing']);
    const renamed = SHIPPED.map(d => (d.id === 'pulse' ? { ...d, id: 'pulse-2' } : d));
    expect(lockProblems(lock, renamed)).toEqual(['pulse: a locked built-in is missing']);
  });

  it('passes when an id is added', () => {
    const added = [...SHIPPED, { ...SHIPPED[0]!, id: 'brand-new' }];
    expect(lockProblems(lock, added)).toEqual([]);
    const relocked = withNewPins(lock, added);
    expect(Object.keys(relocked)).toEqual([...Object.keys(lock), 'brand-new']);
    expect(lockProblems(relocked, added)).toEqual([]);
  });

  it('ignores key order and formatting', () => {
    const reordered = SHIPPED.map(d => Object.fromEntries(Object.entries(d).reverse()) as Doc);
    expect(lockProblems(lock, reordered)).toEqual([]);
  });
});

describe('the built-in catalog', () => {
  it('has 12 + 7 + 7 + 5 = 31 ids, all distinct', () => {
    const count = (c: Preset['category']) => BUILTIN_PRESETS.filter(p => p.category === c).length;
    expect([count('entrance'), count('emphasis'), count('exit'), count('path')]).toEqual([12, 7, 7, 5]);
    expect(new Set(BUILTIN_PRESETS.map(p => p.id)).size).toBe(31);
    expect(BUILTIN_PRESETS.map(p => p.id)).toEqual(SHIPPED.map(d => d.id));
  });

  const paths = BUILTIN_PRESETS.filter(p => p.category === 'path');
  it.each(paths.map(p => [p.id, p] as const))('%s produces only translate keyframes', (_id, p) => {
    const extremes = Object.entries(p.params).flatMap(([name, def]) =>
      def.type === 'number' ? [{ [name]: def.min }, { [name]: def.max }] : []);
    for (const params of [{}, ...extremes]) translateOnly(p, params);
    translateOnly(p, { d: 'M0 0 Q100 -100 200 0', return: true });
    translateOnly(p, { points: [[0, 0], [50, 40], [100, 0]], return: false });
  });

  it('a path preset comes back to the start when the step asks for return', () => {
    const line = paths.find(p => p.id === 'path-line')!;
    const kf = expandPreset(line, { params: { points: [[0, 0], [300, 0]], return: true } }).calls![0]!.kf;
    expect(kf.at(-2)?.translate).toBe('300px 0px');
    expect(kf.at(-1)).toEqual({ offset: 1, translate: '0px 0px' });
  });

  it.each(paths.map(p => [p.id, p] as const))('%s comes back on return without points or d', (_id, p) => {
    const kf = expandPreset(p, { params: { return: true } }).calls![0]!.kf;
    expect(kf.at(-1)?.translate).toBe('0px 0px');
  });

  it('return compresses the authored keyframes into the first half', () => {
    const line = paths.find(p => p.id === 'path-line')!;
    const { calls, problems } = expandPreset(line, { params: { return: true } });
    expect(problems).toEqual([]);
    expect(calls![0]!.kf).toEqual([
      { offset: 0, translate: '0px 0px' },
      { offset: 0.5, translate: '200px 0px' },
      { offset: 1, translate: '0px 0px' },
    ]);
  });
});
