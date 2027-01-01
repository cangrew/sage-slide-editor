// Source-edit round trips on scene HTML with deliberately odd formatting (PLAN 12.2): only
// bytes inside the target range change, and apply-then-inverse restores the original.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { insertChildPatch, insertElement, patchStyle, setArrow, setAttr, setStyle, setText } from '../src/edit-html.ts';
import { readArrow, template } from '../src/primitives.ts';
import { parseDecls } from '../src/edit-html.ts';
import { sceneElements } from '../src/html.ts';
import { applyPatches, makeEdit, type Edit } from '../src/patch.ts';
import { ISSTA } from './helpers.ts';

const ws = fc.constantFrom(' ', '  ', '\t', '\n', '\n\t\t', ' \n  ', '\r\n ');
const optWs = fc.constantFrom('', ' ', '\n', '\t');
const attrName = fc.constantFrom('class', 'title', 'data-x', 'aria-label', 'data-k');
const value = fc.constantFrom('a', 'b c', 'x-1', '', 'k&amp;v', 'é', 'url(x)');
const attr = fc.tuple(attrName, value, fc.constantFrom('"', "'", ''), optWs, optWs).map(([n, v, q, w1, w2]) =>
  q === '' && /^[^\s"'=<>`&]+$/.test(v) ? `${n}${w1}=${w2}${v}` : `${n}${w1}=${w2}${q || '"'}${v}${q || '"'}`);
const bare = fc.constantFrom('data-a', 'hidden');
const decl = fc.tuple(fc.constantFrom('left', 'top', 'width', 'opacity', 'font-size', 'background'), fc.constantFrom('10px', '0', 'url(data:a;b)', '"x;y"', 'calc(1px + 2%)'), fc.constantFrom(':', ': ', ' : ')).map(([n, v, c]) => `${n}${c}${v}`);
const style = fc.tuple(fc.array(decl, { maxLength: 4 }), fc.constantFrom(';', '; ', ' ;'), fc.boolean(), fc.constantFrom('"', "'"))
  .map(([ds, sep, trail, q]) => `style=${q}${ds.join(sep)}${trail && ds.length ? ';' : ''}${q}`);
const inline = fc.constantFrom('text', '<b>bold</b>', '<!-- c -->', '<i\n   class="z">it</i>', '\t', '<br>', '<span class="w">w </span>', '&amp; &lt;', '<em><b>x</b></em>');
const scene = fc.record({
  idq: fc.constantFrom('"T"', "'T'", 'T'),
  attrs: fc.uniqueArray(fc.oneof(attr, bare), { maxLength: 4, selector: (a) => a.split(/[\s=]/)[0] }),
  style: fc.option(style, { nil: undefined }),
  stylePos: fc.nat(4),
  seps: fc.array(ws, { minLength: 8, maxLength: 8 }),
  inner: fc.array(inline, { maxLength: 5 }),
  before: fc.array(fc.constantFrom('<!-- head -->\n', '<p id="o1" style="left:1px">o</p>', '\t<div\n\tclass="q">\n</div>', '<svg viewBox="0 0 1 1"><path id="pa" d="M0 0"/></svg>'), { maxLength: 3 }),
  after: fc.array(fc.constantFrom('\n<!-- tail -->', '<p id="o2">t</p>', '\n\n'), { maxLength: 3 }),
  closeWs: optWs,
}).map((g) => {
  const parts = [...g.attrs];
  if (g.style) parts.splice(Math.min(g.stylePos, parts.length), 0, g.style);
  const attrs = parts.map((a, i) => g.seps[i % 8] + a).join('');
  return `<div class="scene">\n${g.before.join('')}<div${g.seps[7]}id=${g.idq}${attrs}${g.closeWs}>${g.inner.join('')}</div>${g.after.join('')}\n</div>\n`;
});

const target = (text: string) => sceneElements(text).find((e) => e.id === 'T')!;

/** The edit is one patch inside [lo, hi), outside bytes are unchanged, and the inverse restores. */
function checkRoundTrip(text: string, e: Edit, lo: number, hi: number): string {
  expect(e.patches.length).toBeLessThanOrEqual(1);
  const out = applyPatches(text, e.patches);
  for (const p of e.patches) {
    expect(p.range[0]).toBeGreaterThanOrEqual(lo);
    expect(p.range[1]).toBeLessThanOrEqual(hi);
    expect(out.slice(0, p.range[0])).toBe(text.slice(0, p.range[0]));
    expect(out.slice(p.range[0] + p.newText.length)).toBe(text.slice(p.range[1]));
  }
  expect(applyPatches(out, e.inverse)).toBe(text);
  return out;
}

const file = (text: string) => ({ path: 'scenes/s.html', text });

describe('setText', () => {
  it('replaces only the inner range, round trips (property)', () => {
    fc.assert(fc.property(scene, fc.array(inline, { maxLength: 4 }), (text, newInner) => {
      const html = newInner.join('');
      const el = target(text);
      const out = checkRoundTrip(text, setText(file(text), 'T', html), el.loc.startTag!.endOffset, el.loc.endTag!.startOffset);
      const el2 = target(out);
      expect(out.slice(el2.loc.startTag!.endOffset, el2.loc.endTag!.startOffset)).toBe(html);
    }), { numRuns: 300 });
  });
  it('rejects unknown ids, duplicate ids, and elements without an end tag', () => {
    expect(() => setText(file('<p id="a">x</p>'), 'b', 'y')).toThrow(/no element #b/);
    expect(() => setText(file('<p id="a">x</p><p id="a">y</p>'), 'a', 'y')).toThrow(/occurs 2 times/);
    expect(() => setText(file('<img id="a">'), 'a', 'y')).toThrow(/no explicit end tag/);
  });
});

const num = fc.oneof(fc.integer({ min: -50, max: 2000 }), fc.double({ min: 0, max: 100, noNaN: true }).map((v) => +v.toFixed(2)));
const prop = fc.option(fc.oneof(num, fc.constant(null as null), fc.constantFrom('50%', 'auto')), { nil: undefined });
const props = fc.record({ left: prop, top: prop, width: prop, height: prop, fontSize: prop }, { requiredKeys: [] });

describe('setStyle', () => {
  it('rewrites only the style attribute, keeps other declarations, round trips (property)', () => {
    fc.assert(fc.property(scene, props, (text, ps) => {
      const el = target(text);
      const before = parseDecls(el.attrs.get('style') ?? '');
      const out = checkRoundTrip(text, setStyle(file(text), 'T', ps), el.loc.startTag!.startOffset, el.loc.startTag!.endOffset);
      const el2 = target(out);
      const css = el2.attrs.get('style') ?? '';
      const decls = parseDecls(css);
      const val = (n: string) => { const d = [...decls].reverse().find((x) => x.name === n); return d ? css.slice(d.valueStart, d.valueEnd) : undefined; };
      for (const [k, v] of Object.entries(ps)) {
        if (v === undefined) continue;
        const n = k === 'fontSize' ? 'font-size' : k;
        expect(val(n)).toBe(v === null ? undefined : typeof v === 'number' ? `${+v.toFixed(3)}px` : v);
      }
      const touched = new Set(Object.entries(ps).filter(([, v]) => v !== undefined).map(([k]) => (k === 'fontSize' ? 'font-size' : k)));
      const untouched = (ds: typeof before, src: string) => ds.filter((d) => !touched.has(d.name)).map((d) => src.slice(d.start, d.end).trim());
      expect(untouched(decls, css)).toEqual(untouched(before, el.attrs.get('style') ?? ''));
      // siblings untouched
      expect(sceneElements(out).filter((e) => e.id !== 'T').map((e) => [...e.attrs])).toEqual(sceneElements(text).filter((e) => e.id !== 'T').map((e) => [...e.attrs]));
    }), { numRuns: 300 });
  });
  it('formats new properties in the attribute\'s own style', () => {
    expect(patchStyle('left: 1px; top: 2px', { width: 30 })).toBe('left: 1px; top: 2px; width: 30px');
    expect(patchStyle('left:1px;top:2px;', { width: 30, left: 5 })).toBe('left:5px;top:2px;width:30px');
    expect(patchStyle('position:absolute;left:1px;top:2px', { top: null })).toBe('position:absolute;left:1px');
    expect(patchStyle('', { fontSize: 36 })).toBe('font-size:36px');
  });
  it('writes text formatting: color, alignment, weight (unitless), style, family, decoration', () => {
    const text = '<h1 id="T" style="position:absolute;left:10px">a</h1>';
    const e = setStyle(file(text), 'T', {
      color: '#ff2d78', textAlign: 'center', fontWeight: 700, fontStyle: 'italic', fontFamily: '"Inter Tight", sans-serif', textDecoration: 'underline',
    });
    expect(applyPatches(text, e.patches)).toBe(
      '<h1 id="T" style="position:absolute;left:10px;color:#ff2d78;text-align:center;font-weight:700;font-style:italic;font-family:&quot;Inter Tight&quot;, sans-serif;text-decoration:underline">a</h1>');
    const back = setStyle(file(applyPatches(text, e.patches)), 'T', { fontWeight: null, color: 'rgb(1, 2, 3)' });
    expect(applyPatches(applyPatches(text, e.patches), back.patches)).toContain('color:rgb(1, 2, 3);text-align:center;font-style:italic');
    expect(applyPatches(applyPatches(text, e.patches), back.patches)).not.toContain('font-weight');
  });
  it('moves an object in the page flow by a relative offset (the canvas sends position with left/top)', () => {
    const text = '<h1 id="T" style="margin:0">a</h1>';
    const e = setStyle(file(text), 'T', { left: 40, top: 25, position: 'relative' });
    expect(applyPatches(text, e.patches)).toBe('<h1 id="T" style="margin:0;left:40px;top:25px;position:relative">a</h1>');
  });
  it('refuses unknown properties and values that are not a single CSS value', () => {
    const text = '<h1 id="T">a</h1>';
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    expect(code(() => setStyle(file(text), 'T', { position: 'fixed' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { width: 5, height: 5, border: '1px' } as never))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { color: 'red; position:fixed' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { fontFamily: '"Inter, serif' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { fontFamily: '"a;b", serif' }))).toBeUndefined(); // ; inside quotes is fine
    expect(code(() => setStyle(file(text), 'T', { color: '' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { fontSize: Number.NaN }))).toBe('bad-style');
  });
  it('adds a style attribute when there is none', () => {
    const text = '<div id="T"\n  class="x">a</div>';
    const e = setStyle(file(text), 'T', { left: 10, top: 20 });
    expect(applyPatches(text, e.patches)).toBe('<div id="T"\n  class="x" style="left:10px;top:20px">a</div>');
  });
});

describe('setAttr', () => {
  const name = fc.constantFrom('title', 'data-x', 'class', 'data-new', 'hidden');
  const val = fc.oneof(fc.constantFrom('v', 'two words', 'q"uote', "it's", '&', ''), fc.constant(true as const), fc.constant(null));
  it('changes only the target start tag, round trips (property)', () => {
    fc.assert(fc.property(scene, name, val, (text, n, v) => {
      const el = target(text);
      const out = checkRoundTrip(text, setAttr(file(text), 'T', n, v), el.loc.startTag!.startOffset, el.loc.startTag!.endOffset);
      const got = target(out).attrs.get(n);
      expect(got).toBe(v === null ? undefined : v === true ? '' : v);
      expect(sceneElements(out).filter((e) => e.id !== 'T').map((e) => [...e.attrs])).toEqual(sceneElements(text).filter((e) => e.id !== 'T').map((e) => [...e.attrs]));
    }), { numRuns: 300 });
  });
  it('rejects bad attribute names, and tags that repeat the attribute', () => {
    expect(() => setAttr(file('<p id="a">x</p>'), 'a', 'x y', 'v')).toThrow(/bad attribute name/);
    expect(() => setAttr(file('<p id="a" hidden title="hidden" hidden>x</p>'), 'a', 'hidden', null)).toThrow(/repeats the hidden/);
    expect(setAttr(file('<p id="a" hidden title="hidden">x</p>'), 'a', 'hidden', null).patches).toHaveLength(1);
  });
});

describe('setArrow', () => {
  const arrow = template('arrow', { id: 'A', from: { x: 200, y: 300 }, to: { x: 600, y: 300 } })
    .replace(' style="', ' data-name="Flow" data-locked style="opacity:0.5;')
    .replace('color:var(--ink)', 'color:#c33');
  const text = `<div class="scene">\n<p id="o">x</p>${arrow}\n</div>\n`;
  const read = (t: string) => readArrow(t.slice(t.indexOf('<svg'), t.indexOf('</svg>') + 6));
  const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };

  it('moves each endpoint and flips direction, keeping head and width', () => {
    for (const [from, to] of [[{ x: 250, y: 320 }, { x: 600, y: 300 }], [{ x: 200, y: 300 }, { x: 480, y: 120 }], [{ x: 600, y: 300 }, { x: 200, y: 300 }]]) {
      const out = applyPatches(text, setArrow(file(text), 'A', { from: from!, to: to! }).patches);
      expect(read(out)).toEqual({ from, to, head: 'end', width: 2 });
    }
  });
  it('changes head and width only when given', () => {
    const out = applyPatches(text, setArrow(file(text), 'A', { from: { x: 200, y: 300 }, to: { x: 600, y: 400 }, head: 'both', width: 4 }).patches);
    expect(read(out)).toMatchObject({ head: 'both', width: 4 });
    expect(target(out.replace('id="A"', 'id="T"')).attrs.get('data-head')).toBe('both');
  });
  it('is one edit whose inverse is exact, and keeps id, data-name, data-locked, colour and opacity', () => {
    const e = setArrow(file(text), 'A', { from: { x: 100, y: 50 }, to: { x: 700, y: 500 } });
    const out = applyPatches(text, e.patches);
    expect(applyPatches(out, e.inverse)).toBe(text);
    const el = sceneElements(out).find((x) => x.id === 'A')!;
    expect(el.attrs.get('data-name')).toBe('Flow');
    expect(el.attrs.has('data-locked')).toBe(true);
    expect(el.attrs.get('data-made')).toBe('app');
    expect(el.attrs.get('style')).toMatch(/^opacity:0\.5;position:absolute;left:88px;top:38px;width:624px;height:474px;overflow:visible;color:#c33$/);
    expect(out.startsWith('<div class="scene">\n<p id="o">x</p>')).toBe(true);
  });
  it('refuses a hand-edited arrow and a non-arrow element', () => {
    const edited = text.replace('stroke-width="2"', 'stroke-width="2" stroke-dasharray="4"');
    expect(code(() => setArrow(file(edited), 'A', { from: { x: 0, y: 0 }, to: { x: 9, y: 9 } }))).toBe('arrow-edited');
    expect(code(() => setArrow(file(text), 'o', { from: { x: 0, y: 0 }, to: { x: 9, y: 9 } }))).toBe('not-arrow');
    expect(code(() => setArrow(file(text), 'A', { from: { x: 5, y: 5 }, to: { x: 5, y: 5 } }))).toBe('bad-arrow');
  });
  it('refuses a style whose left or top setArrow could not rewrite where readArrow reads it', () => {
    const entity = text.replace(';left:188px', ';&#108;eft:188px');
    const duplicate = text.replace('style="opacity', 'style="left:0px;opacity');
    for (const t of [entity, duplicate]) {
      expect(read(t)).not.toBeNull();
      expect(code(() => setArrow(file(t), 'A', { from: { x: 100, y: 100 }, to: { x: 300, y: 100 } }))).toBe('arrow-edited');
    }
  });
});

describe('insertElement', () => {
  const box = { x: 100, y: 200, w: 300, h: 80 };
  const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
  const tools = () => file(readFileSync(path.join(ISSTA, 'scenes/tools.html'), 'utf8'));

  it('appends an x-box to #c5 at the last child\'s indentation and the inverse is exact', () => {
    const scene = tools();
    const e = insertElement(scene, { kind: 'box', root: 'c5', id: 'nb', box });
    const out = applyPatches(scene.text, e.patches);
    const els = sceneElements(out);
    const nb = els.find((x) => x.id === 'nb')!;
    expect(nb.attrs.get('class')).toBe('x-box');
    expect(nb.attrs.get('data-made')).toBe('app');
    const c5 = els.findIndex((x) => x.id === 'c5');
    const kids = els.filter((x) => x.parent === c5);
    expect(kids[kids.length - 1]).toBe(nb);
    const lineStart = out.lastIndexOf('\n', nb.loc.startOffset - 1) + 1;
    const prev = kids[kids.length - 2]!;
    const prevStart = out.lastIndexOf('\n', prev.loc.startOffset - 1) + 1;
    expect(out.slice(lineStart, nb.loc.startOffset)).toBe(out.slice(prevStart, prev.loc.startOffset));
    expect(applyPatches(out, e.inverse)).toBe(scene.text);
  });

  it('writes data-made="claude" when made is claude', () => {
    const scene = tools();
    const out = applyPatches(scene.text, insertElement(scene, { kind: 'text', root: 'c5', id: 'nt', box, text: 'hi', made: 'claude' }).patches);
    expect(sceneElements(out).find((x) => x.id === 'nt')!.attrs.get('data-made')).toBe('claude');
  });

  it('puts the first child of an empty root at its indentation plus one unit', () => {
    const text = '<main>\n  <div class="scene" id="r"></div>\n</main>\n';
    const e = insertElement(file(text), { kind: 'box', root: 'r', id: 'b', box });
    const out = applyPatches(text, e.patches);
    expect(out).toMatch(/^<main>\n {2}<div class="scene" id="r">\n {4}<div class="x-box" id="b"[^\n]*<\/div>\n {2}<\/div>\n<\/main>\n$/);
    expect(applyPatches(out, e.inverse)).toBe(text);
  });

  it('inserts at an index in the middle, on its own line or inline when siblings share a line', () => {
    const text = '<div class="scene" id="r">\n  <p id="a">a</p>\n  <p id="b">b</p>\n</div>';
    const out = applyPatches(text, insertElement(file(text), { kind: 'box', root: 'r', id: 'n', box, index: 1 }).patches);
    expect(sceneElements(out).filter((x) => x.parent === 0).map((x) => x.id)).toEqual(['a', 'n', 'b']);
    expect(out).toMatch(/<\/p>\n {2}<div class="x-box" id="n"[^\n]*<\/div>\n {2}<p id="b">/);
    const flat = '<div class="scene" id="r"><p id="a">a</p><p id="b">b</p></div>';
    const e = makeEdit({ [file(flat).path]: flat }, [insertChildPatch(file(flat), sceneElements(flat)[0]!, '<i></i>', 1)]);
    expect(applyPatches(flat, e.patches)).toBe('<div class="scene" id="r"><p id="a">a</p><i></i><p id="b">b</p></div>');
    expect(code(() => insertChildPatch(file(flat), sceneElements(flat)[0]!, '<i></i>', 3))).toBe('bad-index');
  });

  it('refuses a root that is not a .scene in this file, and an id already taken', () => {
    const scene = tools();
    expect(code(() => insertElement(scene, { kind: 'box', root: 'tin', id: 'n', box }))).toBe('no-root');
    expect(code(() => insertElement(scene, { kind: 'box', root: 'nope', id: 'n', box }))).toBe('no-root');
    expect(code(() => insertElement(scene, { kind: 'box', root: 'c5', id: 'tin', box }))).toBe('duplicate-id');
  });

  it('refuses an empty id, an id with whitespace and an id that reads as an address', () => {
    const scene = tools();
    for (const id of ['', 'x y', 'x\ty', 'x>y']) {
      expect(code(() => insertElement(scene, { kind: 'box', root: 'c5', id, box }))).toBe('bad-id');
    }
  });

  it('refuses a script or remote image src and keeps a local one', () => {
    const scene = tools();
    const img = (src: string) => () => insertElement(scene, { kind: 'image', root: 'c5', id: 'ni', box, src });
    for (const src of ['javascript:alert(1)', ' JaVaScript:alert(1)', 'java\tscript:alert(1)', 'vbscript:msgbox', 'data:text/html,<script>1</script>', 'https://x.test/a.png']) {
      expect(code(img(src))).toBe('unsafe-attr');
    }
    const out = applyPatches(scene.text, img('assets/a.png')().patches);
    expect(sceneElements(out).find((x) => x.id === 'ni')!.attrs.get('src')).toBe('assets/a.png');
  });

  it('refuses an image src that leaves the talk: a backslash network path, an absolute path or a parent segment', () => {
    const scene = tools();
    const img = (src: string) => () => insertElement(scene, { kind: 'image', root: 'c5', id: 'ni', box, src });
    for (const src of ['\\\\evil.test/x.png', '/\\evil.test/x.png', '\\/evil.test/x.png', '/etc/passwd', '../x.png', 'assets/../../x.png', 'assets\\..\\x.png', '%2e%2E/x.png', ' /x.png']) {
      expect(code(img(src)), src).toBe('unsafe-attr');
    }
    expect(code(img('./assets/a.png'))).toBe('bad-element'); // the primitive itself takes only an assets/ path
    for (const src of ['assets/a..b.png', 'assets/a.png?v=1#..']) {
      expect(sceneElements(applyPatches(scene.text, img(src)().patches)).find((x) => x.id === 'ni')!.attrs.get('src'), src).toBe(src);
    }
  });

  it('refuses to insert after a sibling whose end tag is implied, but not after a void or self-closed one', () => {
    const open = '<div class="scene" id="r">\n  <p id="a">a\n</div>';
    expect(code(() => insertElement(file(open), { kind: 'box', root: 'r', id: 'n', box }))).toBe('no-end-tag');
    for (const text of ['<div class="scene" id="r">\n  <img id="a" src="a.png">\n</div>', '<div class="scene" id="r">\n  <svg id="a"><rect/></svg>\n</div>']) {
      const out = applyPatches(text, insertElement(file(text), { kind: 'box', root: 'r', id: 'n', box }).patches);
      expect(sceneElements(out).filter((x) => x.parent === 0).map((x) => x.id)).toEqual(['a', 'n']);
    }
    const svg = '<svg id="s"><rect id="a"/></svg>';
    const out = applyPatches(svg, [insertChildPatch(file(svg), sceneElements(svg)[0]!, '<rect id="b"/>')]);
    expect(sceneElements(out).filter((x) => x.parent === 0).map((x) => x.id)).toEqual(['a', 'b']);
  });

  it('refuses a parent that is not an element of this file', () => {
    const other = '<x>\n<div id="q"></div>\n</x>';
    const scene = file('<div class="scene" id="r">\n  <p id="a">a</p>\n</div>');
    expect(code(() => insertChildPatch(scene, sceneElements(other)[1]!, '<i></i>'))).toBe('stale-path');
  });
});
