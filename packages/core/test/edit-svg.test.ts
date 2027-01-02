// setSvgAttrs: allowlisted, value-checked attribute writes on SVG parts, addressed by id or by
// element address, with paint precedence (hex as an attribute, a var() token as inline style).
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import * as html from '../src/html.ts';
import { deleteSvgParts, setSvgAttrs, type SvgAttrValue } from '../src/edit.ts';
import { applyPatches, type Edit } from '../src/patch.ts';

vi.mock('../src/html.ts', async (load) => {
  const real = await load<typeof import('../src/html.ts')>();
  return { ...real, sceneElements: vi.fn(real.sceneElements) };
});

const NEED = `<div class="needg" id="need1" data-a style="left:420px"><svg viewBox="0 0 160 110"><rect x="34" y="22" width="78"/><rect x="24" y="14"/><rect x="14" y="6" width="78" height="64" rx="8" fill="#fff"/></svg><b>x</b></div>
<svg id="lines"><g fill="none"><path id="nl1" d="M 905 500 L 650 420"/><path id="nl2" style="stroke: #000; opacity:1" d="M0 0"/></g></svg>`;
const run = (id: string, attrs: Record<string, SvgAttrValue>) => setSvgAttrs({ path: 'scenes/c4.html', text: NEED }, id, attrs);
const apply = (e: Edit) => applyPatches(NEED, e.patches);
const reverts = (e: Edit) => expect(applyPatches(apply(e), e.inverse)).toBe(NEED);

describe('setSvgAttrs', () => {
  it('changes only x and y on an addressed part; a hex stroke and new attributes are attributes', () => {
    const xy = run('need1>svg>rect:2', { x: 20, y: '7.5' });
    expect(apply(xy)).toBe(NEED.replace('<rect x="14" y="6"', '<rect x="20" y="7.5"'));
    const nl = run('nl1', { stroke: '#d93b2b', 'stroke-width': 4, 'data-made': 'app' });
    expect(apply(nl)).toContain('<path id="nl1" d="M 905 500 L 650 420" stroke="#d93b2b" stroke-width="4" data-made="app"/>');
    reverts(xy); reverts(nl);
  });

  it('writes a theme token as a new inline style (inlineStyle)', () => {
    const e = run('nl1', { stroke: 'var(--accent)' });
    expect(apply(e)).toContain('<path id="nl1" d="M 905 500 L 650 420" style="stroke:var(--accent)"/>');
    reverts(e);
  });

  it('patches an existing style: a token replaces the declaration, a hex drops it for the attribute', () => {
    const tok = run('nl2', { stroke: 'var(--ink)', fill: 'var(--bg)' });
    expect(apply(tok)).toContain('style="stroke: var(--ink); opacity:1; fill: var(--bg)"');
    const hex = run('nl2', { stroke: '#123' });
    expect(apply(hex)).toContain('<path id="nl2" style=" opacity:1" d="M0 0" stroke="#123"/>');
    reverts(tok); reverts(hex);
  });

  it('null removes the attribute and any inline paint declaration', () => {
    const a = run('need1>svg>rect:2', { fill: null, rx: null });
    expect(apply(a)).toContain('<rect x="14" y="6" width="78" height="64"/>');
    const b = run('nl2', { stroke: null });
    expect(apply(b)).toContain('<path id="nl2" style=" opacity:1" d="M0 0"/>');
    reverts(a); reverts(b);
    expect(run('nl1', { fill: null }).patches).toEqual([]);
  });

  it('drops an inline declaration that would beat the attribute, and an emptied style attribute', () => {
    const op = run('nl2', { opacity: 0.5 });
    expect(apply(op)).toContain('<path id="nl2" style="stroke: #000" d="M0 0" opacity="0.5"/>');
    const both = run('nl2', { stroke: '#111', opacity: null });
    expect(apply(both)).toContain('<path id="nl2" d="M0 0" stroke="#111"/>');
    const scene = { path: 's.html', text: '<svg><text id="p" style="font-size:10px"/><path id="q" style="str&#111;ke: red"/></svg>' };
    expect(applyPatches(scene.text, setSvgAttrs(scene, 'p', { 'font-size': 20 }).patches)).toContain('<text id="p" font-size="20"/>');
    expect(() => setSvgAttrs(scene, 'q', { stroke: '#000' })).toThrow(/character reference/);
    reverts(op); reverts(both);
  });

  it('accepts the value grammars', () => {
    expect(() => run('nl1', { d: 'M20 12H140a10 10 0 0 1 10 10V72Z', points: '0,0 10,10', transform: 'translate(10 20) rotate(45)',
      'stroke-dasharray': '4 2', 'stroke-linecap': 'round', 'font-size': '24px', 'font-weight': 700, 'text-anchor': 'middle',
      'data-from': 'need1', 'data-to-anchor': 'left', 'data-route': 'elbow', 'data-gap': 6, 'data-made': 'claude' })).not.toThrow();
    for (const d of ['M0 0a1 1 0 011 1', 'm0,0A5 5 0 1,0 9 9z', 'M0 0a1 1 0 0 1 1 1 2 2 0 1120 2']) expect(() => run('nl1', { d })).not.toThrow();
  });

  it('refuses event handlers, links, url( and javascript: values, unknown names and bad values', () => {
    const cases: [Record<string, SvgAttrValue>, RegExp][] = [
      [{ onclick: 'x()' }, /event handler/], [{ onload: null }, /event handler/], [{ href: '#a' }, /not allowed/],
      [{ 'xlink:href': '#a' }, /not allowed/], [{ fill: 'url(#g)' }, /url\(/], [{ 'data-route': 'javascript:alert(1)' }, /javascript:/],
      [{ filter: 'blur(2px)' }, /not allowed/], [{ x: Number.NaN }, /finite/], [{ d: 'M 0 0 L 5' }, /path/], [{ d: 'X 0 0' }, /path/], [{ d: 'M0 0a1 1 0 211 1' }, /path/],
      [{ fill: 'red"' }, /colour/], [{ 'data-made': 'user' }, /app or claude/], [{ transform: 'translate(1) evil' }, /transform/],
      [{ x: '1e999' }, /number/], [{ opacity: '50em' }, /number/], [{ 'data-gap': '3%' }, /number/], [{ d: 'M0,,,0' }, /path/], [{ d: 'M0 0,' }, /path/],
    ];
    for (const [attrs, re] of cases) expect(() => run('nl1', attrs)).toThrow(re);
    expect(() => run('need1', { x: 1 })).toThrow(/not an SVG element/);
    const fo = { path: 's.html', text: '<svg><foreignObject><div id="p"></div></foreignObject></svg>' };
    expect(() => setSvgAttrs(fo, 'p', { x: 1 })).toThrow(/not an SVG element/);
  });
});

const num = fc.integer({ min: -500, max: 500 });
const opt = <T,>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined });
const change = fc.record({
  x: opt(num), y: opt(fc.oneof(num, fc.constant(null))), width: opt(fc.oneof(num.map(String), fc.constant(null))),
  fill: opt(fc.constantFrom('#fff', '#1f8a4c', 'var(--accent)', 'none', null)),
  stroke: opt(fc.constantFrom('#000', 'currentColor', 'var(--ink)', null)), opacity: opt(fc.constantFrom(0.5, 1, null)),
});
const target = fc.constantFrom('need1>svg>rect', 'need1>svg>rect:1', 'need1>svg>rect:2', 'nl1', 'nl2', 'lines>g');

describe('setSvgAttrs round trip', () => {
  it('reverts byte-identically and rewrites only inside start tags (property)', () => {
    fc.assert(fc.property(target, change, (t, attrs) => {
      const e = run(t, attrs as Record<string, SvgAttrValue>);
      reverts(e);
      for (const p of e.patches) expect(NEED.slice(p.range[0], p.range[1])).not.toMatch(/[<>]/);
    }), { numRuns: 300 });
  });
});

const WIRES = `<div class="scene" id="c4">
  <svg class="x-wires" id="c4-x-wires">
    <path id="w1" d="M0 0L10 10"/>
    <path data-head-of="w1" d="M0 0"/><path data-head-of="w1" d="M1 1"/>
    <path id="w2" d="M5 5"/>
  </svg>
  <div id="box"><svg id="plain"><rect/><foreignObject><p id="fo">x</p></foreignObject></svg></div>
</div>`;
const wires = { path: 'scenes/c4.html', text: WIRES };
const del = (keys: string[]) => deleteSvgParts(wires, keys);
const delReverts = (e: Edit) => expect(applyPatches(applyPatches(WIRES, e.patches), e.inverse)).toBe(WIRES);

describe('deleteSvgParts', () => {
  it('removes two id-less rects of #need1 in one edit, both resolved against the pre-edit text', () => {
    const e = deleteSvgParts({ path: 'scenes/c4.html', text: NEED }, ['need1>svg>rect:0', 'need1>svg>rect:2']);
    expect(apply(e)).toBe(NEED.replace('<rect x="34" y="22" width="78"/>', '').replace('<rect x="14" y="6" width="78" height="64" rx="8" fill="#fff"/>', ''));
    reverts(e);
  });

  it('removes a connector with its id-less heads, taking both lines', () => {
    const e = del(['w1', 'c4-x-wires>path:1', 'c4-x-wires>path:2']);
    expect(applyPatches(WIRES, e.patches)).toBe(WIRES.replace('    <path id="w1" d="M0 0L10 10"/>\n', '')
      .replace('    <path data-head-of="w1" d="M0 0"/><path data-head-of="w1" d="M1 1"/>\n', ''));
    delReverts(e);
    const one = del(['c4-x-wires>path:1']);
    expect(applyPatches(WIRES, one.patches)).toBe(WIRES.replace('<path data-head-of="w1" d="M0 0"/>', ''));
  });

  it('parses the scene once however many keys it gets', () => {
    const parse = vi.mocked(html.sceneElements);
    parse.mockClear();
    del(['w1', 'w2', 'c4-x-wires>path:1', 'c4-x-wires>path:2', 'plain>rect:0']);
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it('drops keys nested in another key and repeats of one element', () => {
    const e = del(['w2', 'c4-x-wires', 'c4-x-wires>path:1', 'w1']);
    expect(applyPatches(WIRES, e.patches)).toBe(WIRES.replace(/ {2}<svg class="x-wires"[^]*?<\/svg>\n/, ''));
    delReverts(e);
    expect(applyPatches(WIRES, del(['w1', 'w1']).patches)).toBe(WIRES.replace('    <path id="w1" d="M0 0L10 10"/>\n', ''));
  });

  it('the inverse is exact for any set of parts (property)', () => {
    const all = ['w1', 'w2', 'c4-x-wires>path:1', 'c4-x-wires>path:2', 'c4-x-wires', 'plain>rect:0'];
    fc.assert(fc.property(fc.subarray(all, { minLength: 1 }), (keys) => { delReverts(del(keys)); }));
  });

  it('refuses an empty list, over 200 keys, the scene root, HTML, a plain svg, foreignObject content and a missing id', () => {
    const code = (keys: string[]) => { try { del(keys); return 'ok'; } catch (e) { return (e as { code?: string }).code; } };
    expect(code([])).toBe('no-keys');
    expect(code(Array.from({ length: 201 }, () => 'w1'))).toBe('too-many-keys');
    expect(code(['w1', 'c4'])).toBe('scene-root');
    expect(code(['box'])).toBe('not-svg');
    expect(code(['plain'])).toBe('not-svg');
    expect(code(['fo'])).toBe('not-svg');
    expect(code(['w1', 'nope'])).toBe('no-element');
    expect(code(Array.from({ length: 200 }, () => 'w1'))).toBe('ok');
  });

  it('refuses a part that wraps a scene root through foreignObject', () => {
    const code = (text: string, key: string) => {
      try { deleteSvgParts({ path: 'scenes/s.html', text }, [key]); return 'ok'; } catch (e) { return (e as { code?: string }).code; }
    };
    const wrap = '<div class="scene" id="s"><svg id="v"><g><foreignObject><div class="scene" id="s2"></div></foreignObject></g></svg></div>';
    expect(code(wrap, 'v>g:0')).toBe('scene-root');
    expect(code(wrap, 'v>g:0>foreignobject:0')).toBe('scene-root');
  });

  it('refuses HTML content under an svg title or desc, which parse as HTML like foreignObject', () => {
    const text = '<div class="scene" id="s"><div id="h"><svg id="v"><title id="t"><b id="bb">x</b></title><desc><i id="ii">y</i></desc></svg></div></div>';
    const code = (key: string) => { try { deleteSvgParts({ path: 'scenes/s.html', text }, [key]); return 'ok'; } catch (e) { return (e as { code?: string }).code; } };
    expect(code('bb')).toBe('not-svg');
    expect(code('ii')).toBe('not-svg');
    expect(code('t')).toBe('ok');
  });
});
