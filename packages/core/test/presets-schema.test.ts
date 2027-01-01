import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePreset, KEYFRAME_PROPS, cssProblem } from '../src/index.ts';

const flyIn = () => ({
  format: 'sage-preset/1', id: 'fly-in', name: 'Fly In', category: 'entrance', dur: 0.6,
  params: {
    distance: { type: 'number', default: 200, min: 0, max: 2000 },
    direction: { type: 'enum', default: 'left', values: { left: { x: -1, y: 0 }, right: { x: 1, y: 0 } } },
  },
  calls: [{
    fn: 'anim', at: 0, dur: 'dur', ease: 'out', stagger: 0.05,
    kf: [{ opacity: 0, translate: '{direction.x * distance}px {direction.y * distance}px' }, { opacity: 1, translate: '0px 0px' }],
  }],
});

type Doc = ReturnType<typeof flyIn> & Record<string, unknown>;
const withCall = (patch: Record<string, unknown>): Doc => ({ ...flyIn(), calls: [{ ...flyIn().calls[0]!, ...patch }] });
const withKf = (kf: Record<string, unknown>): Doc => withCall({ kf: [kf] });
const withEnum = (values: Record<string, unknown>): Record<string, unknown> =>
  ({ ...flyIn(), params: { direction: { type: 'enum', default: 'left', values: { left: {}, ...values } } } });
const manyColours = (n: number) =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}`, { type: 'color', default: 'red' }]));

describe('presets schema', () => {
  it('parses a valid fly-in', () => {
    const r = parsePreset(flyIn());
    expect(r.problems).toEqual([]);
    expect(r.preset?.id).toBe('fly-in');
  });

  it('never whitelists transform', () => expect(KEYFRAME_PROPS).not.toContain('transform'));

  it.each([
    ['an unknown keyframe property', withKf({ color: 'red' }), 'calls.0.kf.0.color'],
    ['transform as a keyframe property', withKf({ transform: 'scale(2)' }), 'calls.0.kf.0.transform'],
    ['url()', withKf({ filter: 'url(#x)' }), 'calls.0.kf.0.filter'],
    ['a backslash escape', withKf({ filter: 'blur(\\31 px)' }), 'calls.0.kf.0.filter'],
    ['a code member', { ...flyIn(), code: 'alert(1)' }, 'code'],
    ['a lib member', { ...flyIn(), lib: 'lib/x.js' }, 'lib'],
    ['more than 8 calls', { ...flyIn(), calls: Array.from({ length: 9 }, () => flyIn().calls[0]) }, 'calls'],
    ['an enum default not among its values', { ...flyIn(), params: { direction: { type: 'enum', default: 'up', values: { left: {} } } } }, 'params.direction.default'],
    ['a non-slug id', { ...flyIn(), id: 'Fly In' }, 'id'],
    ['stagger on a draw call', withCall({ fn: 'draw', kf: [{ draw: 0 }, { draw: 1 }] }), 'calls.0.stagger'],
    ['more than 32 keyframes', withCall({ kf: Array.from({ length: 33 }, () => ({ opacity: 1 })) }), 'calls.0.kf'],
    ['a sub that escapes the target', withCall({ sub: ', body' }), 'calls.0.sub'],
    ['a sibling sub', withCall({ sub: ' ~ *' }), 'calls.0.sub'],
    ['a dur over 60 s', { ...flyIn(), dur: 61 }, 'dur'],
    ['an attribute breakout', withKf({ filter: 'blur(1px)" onload="x' }), 'calls.0.kf.0.filter'],
    ['a rule breakout', withKf({ filter: '0}body{display:none' }), 'calls.0.kf.0.filter'],
    ['a line break', withKf({ filter: 'blur(1px)\nfoo' }), 'calls.0.kf.0.filter'],
    ['image-set()', withKf({ filter: 'image-set(x 1x)' }), 'calls.0.kf.0.filter'],
    ['an offset above 1', withCall({ kf: [{ offset: 2, opacity: 0 }] }), 'calls.0.kf.0.offset'],
    ['a negative offset', withCall({ kf: [{ offset: -1e308, opacity: 0 }] }), 'calls.0.kf.0.offset'],
    ['a string offset', withCall({ kf: [{ offset: 'abc', opacity: 0 }] }), 'calls.0.kf.0.offset'],
    ['decreasing offsets', withCall({ kf: [{ offset: 0.6 }, { opacity: 1 }, { offset: 0.4 }] }), 'calls.0.kf.2.offset'],
    ['more than 16 params', { ...flyIn(), params: manyColours(17) }, 'params'],
    ['an over-long label', { ...flyIn(), params: { c: { type: 'color', default: 'red', label: 'x'.repeat(81) } } }, 'params.c.label'],
    ['more than 16 enum values', withEnum(Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`v${i}`, {}]))), 'params.direction.values'],
    ['more than 16 enum fields', withEnum({ left: Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`f${i}`, 0])) }), 'params.direction.values.left'],
    ['a non-identifier enum field', withEnum({ left: { 'a b;}': 4 } }), 'params.direction.values.left.a b;}'],
    ['a constructor enum field', withEnum({ left: { constructor: 3 } }), 'params.direction.values.left.constructor'],
    ['a __proto__ enum field', withEnum({ left: JSON.parse('{"__proto__": {"x": 1}}') }), 'params.direction.values.left.__proto__'],
    ['a constructor param', { ...flyIn(), params: { constructor: { type: 'color', default: 'red' } } }, 'params.constructor'],
  ])('rejects %s', (_name, doc, path) => {
    const r = parsePreset(doc);
    expect(r.preset).toBeNull();
    expect(r.problems.some(p => p.startsWith(`${path}: `))).toBe(true);
  });

  it('accepts descendant and child class subs', () => {
    expect(parsePreset(withCall({ sub: ' .w' })).problems).toEqual([]);
    expect(parsePreset(withCall({ sub: ' > .line .w' })).problems).toEqual([]);
  });

  it('accepts var(--a1) and rejects other var() uses', () => {
    expect(parsePreset(withKf({ filter: 'drop-shadow(0 0 4px var(--a1))' })).problems).toEqual([]);
    expect(cssProblem('var(--a1)')).toBeNull();
    expect(cssProblem('var(x)')).not.toBeNull();
  });

  it('accepts non-decreasing offsets in 0..1 and {expr} templates', () => {
    expect(parsePreset(withCall({ kf: [{ offset: 0, opacity: 0 }, { offset: 0.5 }, { offset: 0.5 }, { offset: 1 }] })).problems).toEqual([]);
    expect(cssProblem('{a * 2}px {b}px')).toBeNull();
    expect(cssProblem('inset(0 {100 - p}% 0 0)')).toBeNull();
    expect(parsePreset({ ...flyIn(), params: manyColours(16) }).problems).toEqual([]);
  });

  it.each(['expression(1)', 'image(x)', 'cross-fade(a, b)', "a'b", 'a>b', '}', '{a;b}', 'javascript:x', '@import x', 'a<b', 'a;b'])('flags %s as unsafe CSS', s =>
    expect(cssProblem(s)).not.toBeNull());

  it('made accepts app and claude only', () => {
    expect(parsePreset({ ...flyIn(), made: 'app' }).preset?.made).toBe('app');
    expect(parsePreset({ ...flyIn(), made: 'claude' }).preset?.made).toBe('claude');
    expect(parsePreset({ ...flyIn(), made: 'gpt' }).problems[0]).toMatch(/^made: /);
  });
});

describe('the presets.get fixture', () => {
  // app-core's preset editor copies KEYFRAME_PROPS and checks its copy against this same fixture.
  const url = new URL('../../../tests/rpc/presets/presets.get.response.json', import.meta.url);
  const doc = (JSON.parse(readFileSync(url, 'utf8')) as { result: { doc: { calls: { kf: object[] }[] } } }).result.doc;

  it('parses and keyframes only whitelisted properties', () => {
    expect(parsePreset(doc).problems).toEqual([]);
    const used = doc.calls.flatMap(c => c.kf.flatMap(k => Object.keys(k)));
    expect(used.filter(p => !(KEYFRAME_PROPS as readonly string[]).includes(p))).toEqual([]);
  });
});
