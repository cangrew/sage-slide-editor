import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { evaluate, isCssColour, PresetError, substitute, type Scope } from '../src/presets/expr.ts';

const scope: Scope = { distance: 200, dur: 0.5, dir: { x: -1, y: 0 }, tint: '#ff0000', bad: 'url(x)' };

describe('evaluate', () => {
  it('honours precedence, associativity, unary minus and parentheses', () => {
    expect(evaluate('1 + 2 * 3', scope)).toBe(7);
    expect(evaluate('(1 + 2) * 3', scope)).toBe(9);
    expect(evaluate('10 - 4 - 3', scope)).toBe(3);
    expect(evaluate('12 / 3 / 2', scope)).toBe(2);
    expect(evaluate('-2 * -3 + 7 % 4', scope)).toBe(9);
    expect(evaluate('.5 + 1.25', scope)).toBe(1.75);
  });

  it('reads params and enum fields', () => {
    expect(evaluate('dir.x * distance', scope)).toBe(-200);
    expect(evaluate('dur * 2 + dir.y', scope)).toBe(1);
  });

  it('rejects division by zero, NaN and overflow', () => {
    for (const src of ['1 / 0', '1 % 0', '0 / 0', 'distance / (dur - 0.5)']) {
      expect(() => evaluate(src, scope), src).toThrow(PresetError);
    }
    expect(() => evaluate('big * big', { big: 1e300 })).toThrow(/finite/);
    expect(() => evaluate('n', { n: Number.NaN })).toThrow(PresetError);
  });

  it('rejects unknown identifiers, missing fields and non-numeric values', () => {
    for (const src of ['nope', 'dir.z', 'dir', 'tint', 'distance.x', 'dir.x.y']) {
      expect(() => evaluate(src, scope), src).toThrow(PresetError);
    }
  });

  it('rejects injection strings', () => {
    const attacks = ['__proto__', 'constructor', 'dir.constructor', 'dir.__proto__', 'prototype', 'alert(1)',
      'distance; 1', '`x`', "'a'", '1e3', 'this', 'x => 1', 'distance[0]', 'a = 1', '1 +', '', '(1', '1)'];
    for (const src of attacks) expect(() => evaluate(src, scope), src).toThrow(PresetError);
    const evil: Scope = JSON.parse('{"__proto__": 1, "constructor": 2}');
    expect(() => evaluate('__proto__ + constructor', evil)).toThrow(PresetError);
    expect(() => evaluate('toString', {})).toThrow(PresetError);
  });

  it('rejects over-long and over-deep input', () => {
    expect(evaluate('1+'.repeat(127) + '1', {})).toBe(128);
    expect(() => evaluate('1+'.repeat(128) + '1', {})).toThrow(/256/);
    expect(evaluate('('.repeat(31) + '1' + ')'.repeat(31), {})).toBe(1);
    expect(() => evaluate('('.repeat(40) + '1' + ')'.repeat(40), {})).toThrow(/deep/);
    expect(() => evaluate('-'.repeat(40) + '1', {})).toThrow(/deep/);
  });

  it('counts only parentheses and unary minus towards the depth cap', () => {
    const nested = (n: number) => '1 - ('.repeat(n) + '1' + ')'.repeat(n);
    expect(evaluate(nested(31), {})).toBe(0);
    expect(() => evaluate(nested(32), {})).toThrow(/deep/);
    expect(evaluate('1 + 2 * 3 - 4 / 2 + 5 % 3 * 2', {})).toBe(9);
  });

  it('rejects malformed inputs and array values with a PresetError', () => {
    const bad: [unknown, unknown][] = [[null, {}], [5, {}], [undefined, {}], ['1', null], ['1', []], ['1', 'x']];
    for (const [src, sc] of bad) {
      expect(() => evaluate(src as string, sc as Scope), String(src)).toThrow(PresetError);
    }
    const arrays = { a: [1, 2] } as unknown as Scope;
    expect(() => evaluate('a.length', arrays)).toThrow(PresetError);
    expect(() => evaluate('a', arrays)).toThrow(PresetError);
    const nestedObject = { o: { f: { g: 1 } } } as unknown as Scope;
    expect(() => evaluate('o.f', nestedObject)).toThrow(PresetError);
  });

  type Node = number | { op: '+' | '-' | '*' | '/' | '%'; l: Node; r: Node } | { neg: Node };
  const PREC = { '+': 1, '-': 1, '*': 2, '/': 2, '%': 2 } as const;
  const node: fc.Arbitrary<Node> = fc.letrec<{ n: Node }>((tie) => ({
    n: fc.oneof({ depthSize: 'small', withCrossShrink: true },
      fc.integer({ min: 0, max: 1000 }),
      fc.record({ op: fc.constantFrom('+', '-', '*', '/', '%'), l: tie('n'), r: tie('n') }),
      fc.record({ neg: tie('n') })),
  })).n;
  const prec = (n: Node): number => typeof n === 'number' ? 4 : 'neg' in n ? 3 : PREC[n.op];
  const show = (n: Node): string => {
    if (typeof n === 'number') return String(n);
    if ('neg' in n) return '-' + (prec(n.neg) >= 3 ? show(n.neg) : `(${show(n.neg)})`);
    const l = prec(n.l) >= PREC[n.op] ? show(n.l) : `(${show(n.l)})`;
    const r = prec(n.r) > PREC[n.op] ? show(n.r) : `(${show(n.r)})`;
    return `${l} ${n.op} ${r}`;
  };
  const ref = (n: Node): number => {
    if (typeof n === 'number') return n;
    if ('neg' in n) return -ref(n.neg);
    const a = ref(n.l), b = ref(n.r);
    if ((n.op === '/' || n.op === '%') && b === 0) throw new Error('zero');
    const v = { '+': a + b, '-': a - b, '*': a * b, '/': a / b, '%': a % b }[n.op];
    if (!Number.isFinite(v)) throw new Error('overflow');
    return v;
  };

  it('matches a reference evaluator on random arithmetic', () => {
    fc.assert(fc.property(node, (n) => {
      const src = show(n);
      fc.pre(src.length <= 256);
      let want: number | undefined;
      try { want = ref(n); } catch { want = undefined; }
      if (want === undefined) expect(() => evaluate(src, {})).toThrow(PresetError);
      else expect(evaluate(src, {})).toBe(want);
    }), { numRuns: 500 });
  });
});

describe('substitute', () => {
  it('fills placeholders and formats numbers to at most 4 decimals', () => {
    expect(substitute('translate({dir.x * distance}px, {dir.y}px)', scope)).toBe('translate(-200px, 0px)');
    expect(substitute('{1 / 3}', scope)).toBe('0.3333');
    expect(substitute('{2 / 3}s {0 - 0}', scope)).toBe('0.6667s 0');
    expect(substitute('{0.00001}', scope)).toBe('0');
    expect(substitute('plain', scope)).toBe('plain');
  });

  it('inserts colour params only when they pass the colour check', () => {
    expect(substitute('drop-shadow(0 0 4px {tint})', scope)).toBe('drop-shadow(0 0 4px #ff0000)');
    expect(() => substitute('{bad}', scope)).toThrow(PresetError);
    expect(() => substitute('{tint + 1}', scope)).toThrow(PresetError);
  });

  it('rejects a non-string template and a non-object scope with PresetError', () => {
    const cases: [unknown, unknown][] = [[5, {}], ['{a}', null], ['x', undefined], ['x', []]];
    for (const [t, s] of cases) expect(() => substitute(t as string, s as Scope)).toThrow(PresetError);
  });

  it('applies the identifier allowlist to colour params', () => {
    for (const name of ['__proto__', 'constructor', 'prototype']) {
      const imported = JSON.parse(`{"${name}":"red"}`) as Scope;
      expect(() => substitute(`{${name}}`, imported), name).toThrow(PresetError);
    }
    expect(substitute('{ tint }', scope)).toBe('#ff0000');
  });

  it('rejects results too large to write as a plain decimal', () => {
    expect(() => substitute(`{1${'0'.repeat(25)}}px`, scope)).toThrow(PresetError);
    expect(() => substitute(`{-1${'0'.repeat(21)}}`, scope)).toThrow(PresetError);
    expect(substitute(`{1${'0'.repeat(20)}}`, scope)).toBe(`1${'0'.repeat(20)}`);
  });

  it('rejects unbalanced braces', () => {
    for (const t of ['{1', '1}', '{{1}}', '{}']) expect(() => substitute(t, scope), t).toThrow(PresetError);
  });
});

describe('isCssColour', () => {
  it('accepts hex, rgb(), hsl(), named and var(--slug)', () => {
    for (const c of ['#fff', '#ffff', '#a1b2c3', '#a1b2c3d4', 'rgb(1, 2, 3)', 'rgba(1 2 3 / 50%)',
      'hsl(120deg 50% 50%)', 'hsla(120, 50%, 50%, .5)', 'rebeccapurple', 'var(--accent-2)']) {
      expect(isCssColour(c), c).toBe(true);
    }
  });

  it('rejects anything else', () => {
    for (const c of ['#ffff1', 'url(x)', 'rgb(1,2,3);x', 'var(--a) x', 'var(--A)', 'expression(1)', 'red;',
      'rgb(calc(1))', '', 'red\\', 'hsl(1 2 3) url(x)', 'rgb(1 2\u20283)', 'rgb(1 2 3\ufeff)',
      'rgb(1\n2\v3)', 'rgb(1\u00a02 3)', 'rgb()', 'hsl()', 'rgb(+-/%,,..)']) {
      expect(isCssColour(c), c).toBe(false);
    }
  });

  it('rejects non-string values', () => {
    for (const v of [['red'], 1, null, undefined, { toString: () => 'red' }]) expect(isCssColour(v)).toBe(false);
  });
});
