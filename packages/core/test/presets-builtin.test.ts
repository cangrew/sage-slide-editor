import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import entrance from '../src/presets/builtin/entrance.json' with { type: 'json' };
import { BUILTIN_PRESETS, expandPreset, parsePreset, type LoweredCall, type Preset } from '../src/index.ts';

const run = promisify(execFile);
const CORE = path.resolve(import.meta.dirname, '..');
const ENTRANCE_IDS = [
  'appear', 'fade', 'rise', 'fly-in', 'zoom-in', 'blur-in', 'wipe', 'pop', 'drop', 'words-rise', 'typewriter', 'draw-line',
];

/** Every param override worth trying: each enum value, and each number param at its min and max. */
function variants(p: Preset): Record<string, unknown>[] {
  return Object.entries(p.params).flatMap(([name, def]): Record<string, unknown>[] => {
    if (def.type === 'enum') return Object.keys(def.values).map(v => ({ [name]: v }));
    if (def.type === 'number') return [def.min, def.max].filter(v => v !== undefined).map(v => ({ [name]: v }));
    return [];
  });
}

const opacities = (calls: readonly LoweredCall[]) =>
  calls.flatMap(c => c.kf.flatMap(k => (k.opacity === undefined ? [] : [k.opacity])));

/** The calls that animate the target itself (no sub), which talk.css hides until an entrance runs. */
const targetCalls = (calls: readonly LoweredCall[]) => calls.filter(c => c.sub === undefined);

describe('built-in presets', () => {
  it('ships the 12 entrances in order', () => {
    expect(BUILTIN_PRESETS.map(p => p.id)).toEqual(ENTRANCE_IDS);
    expect(BUILTIN_PRESETS.every(p => p.category === 'entrance')).toBe(true);
    expect(Object.isFrozen(BUILTIN_PRESETS)).toBe(true);
  });

  it('freezes each preset deeply, so no expansion can change the shared catalog', () => {
    const kf = BUILTIN_PRESETS[0]!.calls[0]!.kf[0] as Record<string, unknown>;
    expect(() => { kf.opacity = 0.5; }).toThrow(TypeError);
    expect(BUILTIN_PRESETS.every(p => Object.isFrozen(p.params) && Object.isFrozen(p.calls))).toBe(true);
  });

  it.each(entrance.map(raw => [raw.id, raw] as const))('%s parses cleanly', (_id, raw) => {
    expect(parsePreset(raw).problems).toEqual([]);
  });

  it.each(BUILTIN_PRESETS.map(p => [p.id, p] as const))('%s expands with defaults, each enum value and extreme numbers', (_id, p) => {
    for (const params of [{}, ...variants(p)]) {
      const r = expandPreset(p, { params });
      expect(r.problems, JSON.stringify(params)).toEqual([]);
      expect(r.calls?.length).toBe(p.calls.length);
    }
  });

  it.each(BUILTIN_PRESETS.map(p => [p.id, p] as const))('%s starts at opacity 0 and ends at 1', (_id, p) => {
    const ops = opacities(targetCalls(expandPreset(p).calls ?? []));
    expect(ops[0]).toBe(0);
    expect(ops.at(-1)).toBe(1);
  });

  it('gives no type call an ease, since type calls ignore it', () => {
    const typeCalls = BUILTIN_PRESETS.flatMap(p => p.calls.filter(c => c.fn === 'type').map(c => [p.id, c.ease]));
    expect(typeCalls).toEqual([['typewriter', undefined]]);
  });

  it('expands to the same calls as before', () => {
    expect(Object.fromEntries(BUILTIN_PRESETS.map(p => [p.id, expandPreset(p).calls]))).toMatchSnapshot();
  });

  it('tsx loads the JSON module too', async () => {
    const script = "import('./src/presets/builtin/index.ts').then(m => console.log(m.BUILTIN_PRESETS.map(p => p.id).join(',')))";
    const { stdout } = await run(process.execPath, ['--import', 'tsx', '-e', script], { cwd: CORE });
    expect(stdout.trim()).toBe(ENTRANCE_IDS.join(','));
  });
});
