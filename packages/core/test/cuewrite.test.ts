import { parseExpressionAt } from 'acorn';
import { describe, expect, it } from 'vitest';
import { assertLiteralCall, isSafeKey, literalSource, methodAllowed } from '../src/cuewrite.ts';

const code = (f: () => unknown): string | undefined => {
  try { f(); } catch (e) { return (e as { code?: string }).code; }
  return undefined;
};
/** The value a written literal evaluates to, read back through acorn (never eval). */
const readBack = (src: string) => (parseExpressionAt(src, 0, { ecmaVersion: 'latest' }) as any);

describe('literalSource', () => {
  it('writes finite numbers, booleans and plain strings', () => {
    expect(literalSource(1.5)).toBe('1.5');
    expect(literalSource(-2)).toBe('-2');
    expect(literalSource(true)).toBe('true');
    expect(literalSource('out')).toBe('"out"');
  });

  it.each([
    ['a closing quote and paren followed by a call', `x'), alert(1), ('`],
    ['a double quote breakout', `x"); fetch("//evil"); ("`],
    ['a </script> string', '</script><script>alert(1)</script>'],
    ['U+2028 and U+2029', 'a\u2028b\u2029c'],
    ['a template literal', '`${alert(1)}`'],
    ['a comment opener', '/* x // y <!-- z'],
  ])('keeps %s inside one string literal', (_, s) => {
    const src = literalSource(s);
    const node = readBack(src);
    expect(node.type).toBe('Literal');
    expect(node.value).toBe(s);
    expect(node.end).toBe(src.length);
    expect(src).not.toMatch(/[\u2028\u2029<]/);
  });

  it.each([
    ['NaN', NaN], ['Infinity', Infinity], ['-Infinity', -Infinity],
    ['an object', { a: 1 }], ['an array', [1]], ['null', null], ['undefined', undefined],
    ['a function', () => 1], ['a bigint', 1n], ['a symbol', Symbol('s')],
  ])('refuses %s', (_, v) => {
    expect(code(() => literalSource(v))).toBe('cue-unsafe-value');
  });
});

describe('isSafeKey and methodAllowed', () => {
  it('accepts option keys of the method', () => {
    expect(isSafeKey('in', 'dur')).toBe(true);
    expect(isSafeKey('count', 'from')).toBe(true);
  });

  it.each(['__proto__', 'constructor', 'prototype', 'toString', 'nope', 'du r', ''])('refuses key %j', (k) => {
    expect(isSafeKey('in', k)).toBe(false);
  });

  it('refuses keys of another method and of unknown methods', () => {
    expect(isSafeKey('show', 'dur')).toBe(false);
    expect(isSafeKey('__proto__', 'dur')).toBe(false);
  });

  it('allows only CUE_OPTIONS methods', () => {
    expect(methodAllowed('in')).toBe(true);
    expect(methodAllowed('draw')).toBe(true);
    for (const m of ['set', 'els', 'lib', '__proto__', 'constructor', 'hasOwnProperty']) expect(methodAllowed(m)).toBe(false);
  });
});

describe('assertLiteralCall', () => {
  const at = (pre: string, call: string): [string, [number, number]] => [pre + call + ';', [pre.length, pre.length + call.length]];

  it('accepts a call whose arguments are literals and objects of literals', () => {
    const [text, range] = at('(B) => { ', `B.in(".a", -1.5, { dur: 2, "ease": "out", op: 1 })`);
    expect(() => assertLiteralCall(text, range)).not.toThrow();
  });

  it('checks only the written arguments when they are named', () => {
    const [text, range] = at('', `B.tween(1, 2, (p) => p, "out")`);
    expect(() => assertLiteralCall(text, range, { written: [0, 1, 3] })).not.toThrow();
    expect(code(() => assertLiteralCall(text, range))).toBe('cue-unsafe-value');
  });

  it.each([
    ['a call argument', `B.in(alert(1), 1)`],
    ['a template literal', 'B.in(`x${y}`, 1)'],
    ['an identifier', `B.in(".a", t)`],
    ['a computed key', `B.in(".a", 1, { [k]: 1 })`],
    ['a spread', `B.in(".a", 1, { ...o })`],
    ['a __proto__ key', `B.in(".a", 1, { __proto__: 1 })`],
    ['a nested object', `B.in(".a", 1, { dur: { a: 1 } })`],
    ['a regex', `B.in(/a/, 1)`],
    ['a method outside CUE_OPTIONS', `B.set(".a", 1)`],
    ['a non B callee', `window.in(".a", 1)`],
    ['a raw </script> string', `B.in("a</script><script>alert(1)//", 1)`],
    ['a raw <!-- string', `B.in("a<!--<script>", 1)`],
    ['a raw U+2028 string', 'B.in(".a\u2028", 1)'],
    ['an option key outside the method defaults', `B.in(".a", 1, { toString: 1 })`],
  ])('refuses %s', (_, call) => {
    const [text, range] = at('', call);
    expect(code(() => assertLiteralCall(text, range))).toBe('cue-unsafe-value');
  });

  it('refuses a range that is not exactly one call', () => {
    const [text] = at('', `B.in(".a", 1), alert(1)`);
    expect(code(() => assertLiteralCall(text, [0, text.length - 1]))).toBe('cue-unsafe-value');
    expect(code(() => assertLiteralCall('B.in(".a", ', [0, 11]))).toBe('cue-broke-parse');
  });

  it('keeps authored keys in a written non-opts object, and escaped strings', () => {
    const [text, range] = at('', `B.anim(".a", 1, 2, { opacity: [0, 1] }, { ease: "\\u003c" })`);
    expect(() => assertLiteralCall(text, range, { written: [4] })).not.toThrow();
  });

  it.each([[[3]], [[-1]], [[1.5]]])('refuses written indices %j that name no argument', (written) => {
    const [text, range] = at('', `B.in(".a", 1)`);
    expect(code(() => assertLiteralCall(text, range, { written }))).toBe('cue-unsafe-value');
  });
});
