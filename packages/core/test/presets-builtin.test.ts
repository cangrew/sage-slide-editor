import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import emphasis from '../src/presets/builtin/emphasis.json' with { type: 'json' };
import entrance from '../src/presets/builtin/entrance.json' with { type: 'json' };
import exit from '../src/presets/builtin/exit.json' with { type: 'json' };
import pathDocs from '../src/presets/builtin/path.json' with { type: 'json' };
import { BUILTIN_PRESETS, expandPreset, parsePreset, type LoweredCall, type Preset } from '../src/index.ts';

const run = promisify(execFile);
const CORE = path.resolve(import.meta.dirname, '..');
const ENTRANCE_IDS = [
  'appear', 'fade', 'rise', 'fly-in', 'zoom-in', 'blur-in', 'wipe', 'pop', 'drop', 'words-rise', 'typewriter', 'draw-line',
];
const EMPHASIS_IDS = ['pulse', 'shake', 'teeter', 'spin', 'grow', 'dim', 'glow'];
const EXIT_IDS = ['disappear', 'fade-out', 'sink', 'fly-out', 'zoom-out', 'blur-out', 'wipe-out'];
const PATH_IDS = ['path-line', 'path-arc', 'path-loop', 'path-zigzag', 'path-custom'];
const ALL_IDS = [...ENTRANCE_IDS, ...EMPHASIS_IDS, ...EXIT_IDS, ...PATH_IDS];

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

const inCategory = (category: Preset['category']) => BUILTIN_PRESETS.filter(p => p.category === category);
const expanded = (p: Preset): LoweredCall[] => expandPreset(p).calls ?? [];
const animated = (calls: readonly LoweredCall[]) => new Set(calls.flatMap(c => c.kf.flatMap(k => Object.keys(k))));
const relOf = (id: string) => expanded(BUILTIN_PRESETS.find(p => p.id === id)!).flatMap(c => c.rel);

describe('built-in presets', () => {
  it('ships the 12 entrances, 7 emphasis, 7 exits and 5 motion paths in order', () => {
    expect(BUILTIN_PRESETS.map(p => p.id)).toEqual(ALL_IDS);
    expect(inCategory('entrance').map(p => p.id)).toEqual(ENTRANCE_IDS);
    expect(inCategory('emphasis').map(p => p.id)).toEqual(EMPHASIS_IDS);
    expect(inCategory('exit').map(p => p.id)).toEqual(EXIT_IDS);
    expect(inCategory('path').map(p => p.id)).toEqual(PATH_IDS);
    expect(Object.isFrozen(BUILTIN_PRESETS)).toBe(true);
  });

  it('freezes each preset deeply, so no expansion can change the shared catalog', () => {
    const kf = BUILTIN_PRESETS[0]!.calls[0]!.kf[0] as Record<string, unknown>;
    expect(() => { kf.opacity = 0.5; }).toThrow(TypeError);
    expect(BUILTIN_PRESETS.every(p => Object.isFrozen(p.params) && Object.isFrozen(p.calls))).toBe(true);
  });

  it.each([...entrance, ...emphasis, ...exit, ...pathDocs].map(raw => [raw.id, raw] as const))('%s parses cleanly', (_id, raw) => {
    expect(parsePreset(raw).problems).toEqual([]);
  });

  it.each(BUILTIN_PRESETS.map(p => [p.id, p] as const))('%s expands with defaults, each enum value and extreme numbers', (_id, p) => {
    for (const params of [{}, ...variants(p)]) {
      const r = expandPreset(p, { params });
      expect(r.problems, JSON.stringify(params)).toEqual([]);
      expect(r.calls?.length).toBe(p.calls.length);
    }
  });

  it.each(inCategory('entrance').map(p => [p.id, p] as const))('%s starts at opacity 0 and ends at 1', (_id, p) => {
    const ops = opacities(targetCalls(expandPreset(p).calls ?? []));
    expect(ops[0]).toBe(0);
    expect(ops.at(-1)).toBe(1);
  });

  it('emphasis never animates transform, and animates opacity only in dim', () => {
    for (const p of inCategory('emphasis')) {
      const props = animated(expanded(p));
      expect(props.has('transform'), p.id).toBe(false);
      expect(props.has('opacity'), p.id).toBe(p.id === 'dim');
    }
  });

  it('spin and teeter mark rotate in rel, pulse and grow mark scale in rel', () => {
    expect(relOf('spin')).toContain('rotate');
    expect(relOf('teeter')).toContain('rotate');
    expect(relOf('pulse')).toContain('scale');
    expect(relOf('grow')).toContain('scale');
  });

  it('filter emphasis rests at blur(0px)', () => {
    const filtered = inCategory('emphasis').filter(p => animated(expanded(p)).has('filter'));
    expect(filtered.map(p => p.id)).toEqual(['glow']);
    for (const call of filtered.flatMap(expanded)) {
      expect(call.kf[0]?.filter).toBe('blur(0px)');
      expect(call.kf.at(-1)?.filter).toBe('blur(0px)');
    }
  });

  // wipe-out is exempt from the one-keyframe rule: clip-path cannot interpolate from `none`, so it states its start.
  it.each(inCategory('exit').map(p => [p.id, p] as const))('%s has exactly one keyframe, at opacity 0', (id, p) => {
    for (const params of [{}, ...variants(p)]) {
      const calls = expandPreset(p, { params }).calls ?? [];
      expect(calls.length).toBe(1);
      expect(calls.map(c => c.kf.length)).toEqual([id === 'wipe-out' ? 2 : 1]);
      expect(calls[0]?.kf.at(-1)?.opacity).toBe(0);
    }
  });

  it('every clip-path exit starts from a defined, unclipped inset', () => {
    const clipped = inCategory('exit').filter(p => animated(expanded(p)).has('clipPath'));
    expect(clipped.map(p => p.id)).toEqual(['wipe-out']);
    for (const p of clipped) {
      for (const params of [{}, ...variants(p)]) {
        const [first] = expandPreset(p, { params }).calls?.[0]?.kf ?? [];
        expect(first, JSON.stringify(params)).toEqual({ clipPath: 'inset(0% 0% 0% 0%)' });
      }
    }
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
    expect(stdout.trim()).toBe(ALL_IDS.join(','));
  });
});
