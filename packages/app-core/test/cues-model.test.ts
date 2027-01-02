import { describe, expect, it } from 'vitest';
import { CUE_OPTIONS, EFFECT_FAMILIES } from '../../core/src/cues.ts';
import * as M from '../src/cues-model.ts';
import type { Cue } from '../src/cues-protocol.ts';
import { editOpSchema } from '../src/edit-protocol.ts';

const key = { method: 'in', sel: '#c5-eye', nth: 0, text: "B.in('#c5-eye', 1.2, { y: 20 })" };
const js: Cue = {
  beat: 'tools.rr', origin: 'js', method: 'in', sel: '#c5-eye', key, file: 'beats/tools.js', range: [10, 41],
  count: 1, calls: 1, start: 1.2, end: 2.2, targets: ['c5-eye'], loc: { file: 'beats/tools.js', line: 12, col: 3 },
  lock: null, editable: ['t', 'method', 'dur', 'y'], opts: { y: 20 }, t: 1.2, dur: null, opacity: true,
};
const build: Cue = { ...js, origin: 'build', build: 0, key: undefined, file: undefined, range: undefined };

describe('cue op builders', () => {
  it('builds ops that parse with editOpSchema and carry the text guard', () => {
    const ops = [
      M.retime(js, 2.5), M.setDur(js, 0.4), M.setOpt(js, 'y', 12), M.setOpt(js, 'blur', null),
      M.swapEffect(js, 'words'), M.removeCue(js),
    ];
    for (const op of ops) {
      expect(editOpSchema.parse(op)).toStrictEqual(op);
      expect(op.args).toMatchObject({ ref: 'tools.rr', key });
    }
    expect(ops.map((o) => o.op === 'setCue' ? o.args.set : o.op)).toStrictEqual([
      { t: 2.5 }, { dur: 0.4 }, { opts: { y: 12 } }, { opts: { blur: null } }, { method: 'words' }, 'deleteCue',
    ]);
  });

  it('refuses build rows, non-finite times and cross-family swaps', () => {
    expect(() => M.retime(build, 1)).toThrow(/build step/);
    expect(() => M.removeCue(build)).toThrow(/build step/);
    expect(() => M.retime(js, Number.NaN)).toThrow(/finite/);
    expect(() => M.setDur(js, Infinity)).toThrow(/finite/);
    expect(() => M.setOpt(js, 'y', Number.NaN)).toThrow(/finite/);
    expect(() => M.setOpt(js, 'y', -Infinity)).toThrow(/finite/);
    expect(() => M.setOpt(js, 'a-b', 1)).toThrow(/not an option name/);
    for (const name of ['__proto__', 'constructor', 'prototype']) {
      expect(() => M.setOpt(js, name, 1)).toThrow(/not an option name/);
    }
    expect(() => M.swapEffect(js, 'show')).toThrow(/cannot become show/);
    expect(() => M.swapEffect({ ...js, method: 'anim', key: { ...key, method: 'anim' } }, 'in')).toThrow(/cannot become/);
  });
});

describe('lockLabel', () => {
  it('names every lock reason', () => {
    expect(M.lockLabel('loop')).toBe('Runs in a loop');
    expect(M.lockLabel('helper')).toBe('Made by a helper function');
    for (const lock of ['loop', 'conditional', 'helper', 'absolute', 'computed', 'unparsed'] as const) {
      expect(M.lockLabel(lock).length).toBeGreaterThan(0);
    }
  });

  it('adds file:line when the row has a location', () => {
    expect(M.lockText({ ...js, lock: 'loop' })).toBe('Runs in a loop · beats/tools.js:12');
    expect(M.lockText({ ...js, lock: 'helper', loc: undefined })).toBe('Made by a helper function');
    expect(M.lockText(js)).toBeNull();
  });
});

describe('Ask Claude about a locked cue', () => {
  const helper: Cue = {
    ...js, method: 'B.lib.tools.tool', sel: null, key: undefined, targets: ['#tc-rr', '#m-rr/1'], lock: 'helper',
    loc: { file: 'lib/tools.js', line: 55, col: 11 },
  };

  it('explains helper, loop and computed cues for the draft', () => {
    expect(M.cueAskText(helper)).toBe('the helper B.lib.tools.tool makes it');
    expect(M.cueAskText({ ...helper, count: 3 })).toBe('the helper B.lib.tools.tool makes it (it ran 3 times)');
    expect(M.cueAskText({ ...js, lock: 'loop', count: 4 })).toBe('it runs inside a loop (it ran 4 times)');
    expect(M.cueAskText({ ...js, lock: 'computed' })).toBe('it uses a computed value');
    expect(M.cueAskText(js)).toBeNull();
  });

  it('gives the context with beat, method, target, reason and file:line', () => {
    expect(M.cueAskContext(helper)).toStrictEqual({
      beat: 'tools.rr', method: 'B.lib.tools.tool', sel: '#tc-rr',
      reason: 'the helper B.lib.tools.tool makes it', file: 'lib/tools.js', line: 55,
    });
    expect(M.cueAskContext({ ...js, lock: 'loop', loc: undefined, file: undefined })).toStrictEqual({
      beat: 'tools.rr', method: 'in', sel: '#c5-eye', reason: 'it runs inside a loop',
    });
    expect(M.cueAskContext({ ...helper, targets: [] }).sel).toBe('B.lib.tools.tool');
  });

  it('names the motion file of a locked cue that never ran', () => {
    const ctx = M.cueAskContext({ ...js, lock: 'conditional', count: 0, loc: undefined });
    expect([ctx.file, ctx.line]).toStrictEqual(['beats/tools.js', undefined]);
  });

  it('falls back past an empty sel and clips long values to the askAbout bounds', () => {
    expect(M.cueAskContext({ ...js, lock: 'loop', sel: '' }).sel).toBe('c5-eye');
    const long = M.cueAskContext({ ...helper, method: `((b) => { ${'x'.repeat(600)} })` });
    expect(long.method).toHaveLength(M.ASK_FIELD_MAX);
    expect(long.sel).toBe('#tc-rr');
    expect(long.reason!.length).toBeLessThanOrEqual(M.ASK_REASON_MAX);
  });
});

describe('optionFields', () => {
  it('lists the options in engine order with their defaults, leaving dur to its own field', () => {
    expect(M.optionFields('out')).toStrictEqual([
      { name: 'y', placeholder: -30 }, { name: 'x', placeholder: 0 }, { name: 'scale', placeholder: 1 },
      { name: 'blur', placeholder: 10 }, { name: 'stagger', placeholder: 0 }, { name: 'ease', placeholder: 'inOut' },
    ]);
    expect(M.optionFields('count')).toStrictEqual([{ name: 'from', placeholder: 0 }, { name: 'format', placeholder: null }]);
    expect(M.optionFields('hide')).toStrictEqual([]);
    expect(M.optionFields('W.px')).toStrictEqual([]);
    expect(M.optionFields('toString')).toStrictEqual([]);
  });

  it('mirrors core CUE_OPTIONS and EFFECT_FAMILIES', () => {
    const core = Object.fromEntries(Object.entries(CUE_OPTIONS).map(([m, s]) => [m, s.defaults]));
    expect(M.OPTION_DEFAULTS).toStrictEqual(core);
    expect(M.EFFECT_FAMILIES).toStrictEqual(EFFECT_FAMILIES);
  });
});
