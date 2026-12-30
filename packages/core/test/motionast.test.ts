import { describe, expect, it } from 'vitest';
import { beatParam, callSites, fmtNum, numLit, type MotionSite } from '../src/motionast.ts';
import { registrations } from '../src/motionsrc.ts';

const sitesOf = (body: string, params = '(B)') => {
  const text = `Talk.beat('c.x', ${params} => ${body});`;
  const fn = registrations(text)[0]!.fn as any;
  const bName = beatParam(fn);
  const rows = bName ? callSites(fn, bName) : [];
  return { text, bName, rows };
};
const src = (text: string, s: MotionSite) => text.slice(s.call.start, s.call.end);
const flags = (s: MotionSite) => [s.kind, s.method, s.inLoop, s.inConditional, s.exprBody];

describe('beatParam', () => {
  it('names a simple first parameter and refuses destructuring', () => {
    expect(sitesOf('{}').bName).toBe('B');
    expect(sitesOf('{}', '(K)').bName).toBe('K');
    expect(sitesOf('{}', '({ in: i })').bName).toBeNull();
  });
});

describe('numLit and fmtNum', () => {
  it('reads plain and negated numeric literals only', () => {
    const { rows } = sitesOf("{ B.tween(-0.5, 2, f); B.in('#a', t); }");
    expect(numLit(rows[0]!.call.arguments[0])?.value).toBe(-0.5);
    expect(numLit(rows[0]!.call.arguments[1])?.value).toBe(2);
    expect(numLit(rows[1]!.call.arguments[1])).toBeNull();
    expect(numLit(undefined)).toBeNull();
    expect(fmtNum(0.1 + 0.2)).toBe('0.3');
  });
});

describe('callSites', () => {
  it('finds direct calls in loops, forEach, if and ternary', () => {
    const { rows } = sitesOf(`{
  B.in('#a', 0);
  for (let i = 0; i < 2; i++) B.in('#b', i);
  W.MS.forEach((m, i) => { B.out('#c', i); });
  if (x) B.show('#d', 1); else B.hide('#d', 1);
  x ? B.set('#e', 1, {}) : B.words('#e', 2);
  while (y) { B.draw('#f', 0, 1); }
  switch (k) { case 1: B.in('#g', 1); }
  try { B.in('#h', 0); } catch (e) { B.in('#i', 0); }
}`);
    expect(rows.map(flags)).toEqual([
      ['direct', 'in', false, false, false],
      ['direct', 'in', true, false, false],
      ['direct', 'out', true, false, false],
      ['direct', 'show', false, true, false],
      ['direct', 'hide', false, true, false],
      ['direct', 'set', false, true, false],
      ['direct', 'words', false, true, false],
      ['direct', 'draw', true, false, false],
      ['direct', 'in', false, true, false],
      ['direct', 'in', false, false, false],
      ['direct', 'in', false, true, false],
    ]);
    expect(rows.every((r) => r.stmt?.type === 'ExpressionStatement')).toBe(true);
  });

  it('marks B.T calls absolute', () => {
    const { text, rows } = sitesOf("{ B.T.in('#a', 9); }");
    expect(rows.map(flags)).toEqual([['absolute', 'in', false, false, false]]);
    expect(src(text, rows[0]!)).toBe("B.T.in('#a', 9)");
  });

  it('treats a call passing B as a helper site, and ignores B.els()', () => {
    const { text, rows } = sitesOf("{ const D = B.lib.device; W.px(B, 1); D.press(B, 2); B.els('#a').forEach(f); B.in(B.els('#a'), 1); }");
    expect(rows.map(flags)).toEqual([
      ['helper', null, false, false, false],
      ['helper', null, false, false, false],
      ['direct', 'in', false, false, false],
    ]);
    expect(rows.map((r) => src(text, r))).toEqual(['W.px(B, 1)', 'D.press(B, 2)', "B.in(B.els('#a'), 1)"]);
  });

  it('reads string-keyed computed calls on B, and a non-time B method that passes B is a helper', () => {
    const { rows } = sitesOf("{ B['in']('#a', 1); B[k]('#a', 1); B.helper(B, 2); B.els(B); }");
    expect(rows.map(flags)).toEqual([
      ['direct', 'in', false, false, false],
      ['helper', null, false, false, false],
      ['helper', null, false, false, false],
    ]);
  });

  it('treats find, sort and the Array.from map callback as loops', () => {
    const { rows } = sitesOf(`{
  Array.from({ length: 9 }, (_, i) => B.in('#a', i));
  Array.from(xs, f).forEach(() => B.out('#b', 1));
  [1, 2].find((m) => B.in('#a', m));
  xs.sort(() => B.set('#c', 1));
  Array.from(() => B.show('#d', 1));
}`);
    expect(rows.map((r) => r.inLoop)).toEqual([true, true, true, true, false]);
  });

  it('flags an expression body and gives it no statement', () => {
    const { rows } = sitesOf('B.lib.stations.station(B, 0, 0.7)');
    expect(rows.map(flags)).toEqual([['helper', null, false, false, true]]);
    expect(rows[0]!.stmt).toBeNull();
  });

  it('uses the beat parameter name, not a literal B', () => {
    const { rows } = sitesOf("{ K.in('#a', 1); B.in('#a', 1); }", '(K)');
    expect(rows.map(flags)).toEqual([['direct', 'in', false, false, false]]);
  });
});
