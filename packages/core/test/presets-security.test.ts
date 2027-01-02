// B11.1 adversarial review of the untrusted-preset surface in core: parsePreset, the expression
// evaluator and the expander never throw anything but PresetError, never pollute a prototype, and
// every string they emit for CSS passes cssProblem. docs/security.md "Presets" indexes these cases.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cssProblem, expandPreset, parsePreset, SUB_SELECTOR, type LoweredCall } from '../src/index.ts';
import { evaluate, PresetError, substitute, type Scope } from '../src/presets/expr.ts';

const base = (patch: Record<string, unknown> = {}, call: Record<string, unknown> = {}) => ({
  format: 'sage-preset/1', id: 'fuzz', name: 'Fuzz', category: 'emphasis', dur: 1,
  params: {
    distance: { type: 'number', default: 10, min: 0, max: 100 },
    side: { type: 'enum', default: 'left', values: { left: { x: -1 }, right: { x: 1 } } },
    tint: { type: 'color', default: 'red' },
  },
  calls: [{ fn: 'anim', dur: 'dur', kf: [{ filter: 'blur(1px)' }, { filter: 'none' }], ...call }],
  ...patch,
});

/** Pieces that are harmless alone and hostile together: breakouts, fetches, prototype names, templates. */
const PIECES = [
  'url(', 'image-set(', 'expression(', 'javascript:', '@import', '}', '{', ';', '"', "'", '\\', '<', '>', '\n',
  '/*', '*/', 'var(', 'var(--a)', 'blur(', ')', '(', 'px', ' ', '1', '.', '-', '*', '/', '%', 'dur', 'distance',
  'side.x', 'tint', '__proto__', 'constructor', 'prototype', '{dur}', '{tint}', '{side.x * distance}', 'red',
];
const hostile = fc.array(fc.constantFrom(...PIECES), { maxLength: 12 }).map((p) => p.join(''));
const anyText = fc.oneof(hostile, fc.string({ maxLength: 40 }));

const protoNames = () => Object.getOwnPropertyNames(Object.prototype).sort();
const PROTO = protoNames();
function expectNoPollution() {
  expect(protoNames()).toEqual(PROTO);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
}

/** Every string a lowered call sends toward CSS: keyframe values, ease and sub. */
function cssStrings(calls: readonly LoweredCall[]): string[] {
  return calls.flatMap((c) => [
    ...c.kf.flatMap((k) => Object.values(k).filter((v): v is string => typeof v === 'string')),
    ...(c.ease === undefined ? [] : [c.ease]),
  ]);
}

const onlyPresetError = (work: () => unknown) => {
  try { work(); } catch (e) { expect(e).toBeInstanceOf(PresetError); }
};

describe('parsePreset fuzzing', () => {
  it('never throws on any JSON value, whole or as one member of a valid preset, and never pollutes', () => {
    const member = fc.tuple(fc.constantFrom('params', 'calls', 'id', 'made', 'code', '__proto__'), fc.jsonValue())
      .map(([k, v]) => JSON.parse(JSON.stringify({ ...base(), [k]: v })) as unknown);
    fc.assert(fc.property(fc.oneof(fc.jsonValue(), member), (raw) => {
      const r = parsePreset(raw);
      expect(r.preset === null).toBe(r.problems.length > 0);
    }), { numRuns: 300 });
    expectNoPollution();
  });
});

describe('expression evaluator fuzzing', () => {
  const scope: Scope = Object.freeze({ dur: 1, distance: 5, side: { x: -1 }, tint: 'red' });

  it('evaluate and substitute throw only PresetError and return finite numbers or strings', () => {
    fc.assert(fc.property(anyText, (src) => {
      onlyPresetError(() => expect(Number.isFinite(evaluate(src, scope))).toBe(true));
      onlyPresetError(() => expect(typeof substitute(src, scope)).toBe('string'));
    }), { numRuns: 2000 });
    expectNoPollution();
  });

  it('throws only PresetError with a hostile scope', () => {
    const scopes = fc.dictionary(fc.constantFrom('dur', 'x', 'toString', 'valueOf', 'hasOwnProperty'), fc.jsonValue());
    fc.assert(fc.property(anyText, scopes, (src, s) => {
      onlyPresetError(() => evaluate(src, s as Scope));
      onlyPresetError(() => substitute(src, s as Scope));
    }), { numRuns: 1000 });
    expectNoPollution();
  });

  it('refuses over-deep and over-long expressions with PresetError, not a stack overflow', () => {
    for (const src of [`${'('.repeat(5000)}1${')'.repeat(5000)}`, `${'-'.repeat(5000)}1`, `${'('.repeat(33)}1${')'.repeat(33)}`, '1+'.repeat(200) + '1'])
      expect(() => evaluate(src, scope)).toThrow(PresetError);
    expect(evaluate(`${'('.repeat(31)}1${')'.repeat(31)}`, scope)).toBe(1);
  });
});

describe('expander output is always safe CSS', () => {
  const overrides = fc.record({
    distance: fc.oneof(fc.double(), fc.jsonValue()),
    side: fc.oneof(anyText, fc.constantFrom('left', 'right', '__proto__', 'constructor')),
    tint: anyText,
  }, { requiredKeys: [] });

  it('fuzzed keyframes, ease, timing and params expand without throwing, to safe CSS only', () => {
    const kfValue = fc.oneof(anyText, fc.double());
    const call = fc.record({
      at: fc.oneof(anyText, fc.double()), ease: anyText,
      kf: fc.array(fc.record({ filter: kfValue, translate: kfValue, clipPath: kfValue }, { requiredKeys: [] }), { minLength: 1, maxLength: 3 }),
    }, { requiredKeys: ['kf'] });
    let parsed = 0;
    fc.assert(fc.property(call, anyText, overrides, (c, tint, params) => {
      const raw = base({}, c);
      const { preset } = parsePreset({ ...raw, params: { ...raw.params, tint: { type: 'color', default: tint } } });
      if (!preset) return;
      parsed++;
      const r = expandPreset(preset, { params, dur: 2 });
      for (const s of cssStrings(r.calls ?? [])) expect(cssProblem(s)).toBeNull();
      for (const c2 of r.calls ?? []) if (c2.sub !== undefined) expect(c2.sub).toMatch(SUB_SELECTOR);
    }), { numRuns: 1500 });
    expect(parsed).toBeGreaterThan(20);
    expectNoPollution();
  });

  it('a colour param override cannot inject CSS; the default plays instead', () => {
    const preset = parsePreset(base({}, { kf: [{ filter: 'drop-shadow(0 0 4px {tint})' }, { filter: 'none' }] })).preset!;
    for (const tint of ['red;} body{background:url(//e.x/a)', 'red)" onload="x', 'url(//e.x)', 'var(--a) url(x)', 'rgb(1,2,3);x:y', 'red\\3b']) {
      const r = expandPreset(preset, { params: { tint } });
      expect(r.problems.join('\n')).toMatch(/params\.tint/);
      expect(r.calls![0]!.kf[0]!.filter).toBe('drop-shadow(0 0 4px red)');
    }
  });

  it('keyframe and ease injection attempts are refused at parse time', () => {
    const attempts = ['1px) } * { color: red', 'blur(1px); color: red', 'url(//e.x/a.svg)', 'image-set("a.png")', 'expression(alert(1))',
      'javascript:alert(1)', '@import x', '\\75rl(x)', 'blur(1px)</style><script>', 'var(--a;b)', 'attr(data-x)', 'env(x)'];
    for (const v of attempts) {
      expect(parsePreset(base({}, { kf: [{ filter: v }] })).preset, v).toBeNull();
      expect(parsePreset(base({}, { ease: v })).preset, v).toBeNull();
    }
    expect(parsePreset(base({}, { sub: ' .w, body' })).preset).toBeNull();
  });

  // Found by this review: a long sub backtracked exponentially and a long value quadratically, so one
  // imported preset could hang the sidecar. The test timeout pins both fixes.
  it('refuses over-long and over-large input with problems, never a throw or a hang', () => {
    const kf = Array.from({ length: 33 }, () => ({ opacity: 1 }));
    const deep = JSON.parse(`${'['.repeat(5000)}1${']'.repeat(5000)}`);
    const cases = [
      base({ name: 'x'.repeat(81) }), base({ description: 'x'.repeat(501) }), base({}, { kf }),
      base({ calls: Array.from({ length: 9 }, () => base().calls[0]) }), base({}, { dur: `1+${'0+'.repeat(200)}1` }),
      base({}, { kf: [{ filter: 'x'.repeat(1_000_000) }] }), base({}, { sub: `${'  .a'.repeat(5000)}!` }),
      base({}, { kf: [{ filter: `${'  '.repeat(50_000)}(` }] }), base({}, { kf: [{ filter: deep }] }), base({ params: deep }),
    ];
    for (const raw of cases) {
      const r = parsePreset(raw);
      expect(r.preset).toBeNull();
      expect(r.problems.length).toBeGreaterThan(0);
    }
  });
});
