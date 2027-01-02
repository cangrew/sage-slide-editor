// Source-edit round trips on scene HTML with deliberately odd formatting (PLAN 12.2): only
// bytes inside the target range change, and apply-then-inverse restores the original.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deleteElement, patchStyle, reorderElement, setAttr, setStyle, setText, type StackTo } from '../src/edit-html.ts';
import { parseDecls } from '../src/edit-html.ts';
import { sceneElements } from '../src/html.ts';
import { applyPatches, type Edit } from '../src/patch.ts';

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
  it('writes fill, border, radius, opacity and zIndex (opacity and zIndex unitless)', () => {
    const text = '<div id="T" style="left:1px">a</div>';
    const e = setStyle(file(text), 'T', {
      background: 'var(--a1)', borderColor: '#000', borderWidth: 2, borderStyle: 'dashed', borderRadius: 8, opacity: 0.5, zIndex: 3,
    });
    expect(applyPatches(text, e.patches)).toBe(
      '<div id="T" style="left:1px;background:var(--a1);border-color:#000;border-width:2px;border-style:dashed;border-radius:8px;opacity:0.5;z-index:3">a</div>');
  });
  it('refuses out-of-range opacity, zIndex and unknown border styles', () => {
    const text = '<div id="T">a</div>';
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    expect(code(() => setStyle(file(text), 'T', { opacity: 2 }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { opacity: '-0.1' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { borderStyle: 'groove' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { zIndex: 1.5 }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { zIndex: -1 }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { opacity: '0.25', zIndex: '4', borderStyle: null }))).toBeUndefined();
  });
  it('refuses character references, which an existing style attribute would decode into new declarations', () => {
    const text = '<div id="T" style="left:1px">a</div>';
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    expect(code(() => setStyle(file(text), 'T', { background: 'red&#59position:fixed' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { zIndex: 'var(--z)&#59z-index:-5' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { borderColor: 'red&#x3bopacity:0' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { fontFamily: '"a&#34;;position:fixed"' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { fontFamily: '"Black & White", serif' }))).toBeUndefined();
  });
  it('refuses values that load a resource or run script', () => {
    const text = '<div id="T">a</div>';
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    expect(code(() => setStyle(file(text), 'T', { background: 'url(javascript:alert(1))' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { background: 'expression(alert(1))' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { background: 'URL(https://x.example/t)' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { background: 'image-set("https://x.example/t" 1x)' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { color: 'javascript:x' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { fontFamily: '@import x' }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { background: 'linear-gradient(red, blue)' }))).toBeUndefined();
  });
  it('takes only strings for background and borderColor', () => {
    const text = '<div id="T">a</div>';
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    expect(code(() => setStyle(file(text), 'T', { background: 5 as never }))).toBe('bad-style');
    expect(code(() => setStyle(file(text), 'T', { borderColor: 5 as never }))).toBe('bad-style');
  });
  it('takes opacity and zIndex only as plain decimals, in range, or a var(--token)', () => {
    const text = '<div id="T">a</div>';
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    for (const zIndex of ['0x10', '.5e1', '4.0', 1e21, 2147483648, 'var(--a) 7', 'var(--a', 'auto']) {
      expect(code(() => setStyle(file(text), 'T', { zIndex }))).toBe('bad-style');
    }
    for (const opacity of ['0x1', '5e-1', '50%', 'var(--a) 7', 'var(--a']) {
      expect(code(() => setStyle(file(text), 'T', { opacity }))).toBe('bad-style');
    }
    const e = setStyle(file(text), 'T', { zIndex: 2147483647, opacity: ' .25 ' });
    expect(applyPatches(text, e.patches)).toBe('<div id="T" style="z-index:2147483647;opacity: .25 ">a</div>');
    expect(code(() => setStyle(file(text), 'T', { zIndex: 'var(--z-top)', opacity: '1.0' }))).toBeUndefined();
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

describe('deleteElement', () => {
  const del = (text: string, id: string) => {
    const e = deleteElement(file(text), id);
    const out = applyPatches(text, e.patches);
    expect(applyPatches(out, e.inverse)).toBe(text);
    return out;
  };
  it('removes an inline element and only its range', () => {
    expect(del('<div class="scene" id="s"><p>a <b id="x">b</b> c</p></div>', 'x')).toBe('<div class="scene" id="s"><p>a  c</p></div>');
  });
  it('removes an element on its own line together with that line', () => {
    const text = '<div class="scene" id="s">\n  <p id="a">a</p>\n  <p id="x" style="left:1px">x</p>\r\n  <p id="b">b</p>\n</div>\n';
    expect(del(text, 'x')).toBe('<div class="scene" id="s">\n  <p id="a">a</p>\n  <p id="b">b</p>\n</div>\n');
  });
  it('keeps the line when something else shares it', () => {
    const text = '<div class="scene" id="s">\n  <p id="x">x</p> <p id="b">b</p>\n</div>';
    expect(del(text, 'x')).toBe('<div class="scene" id="s">\n   <p id="b">b</p>\n</div>');
  });
  it('removes a void <img> and a self-closing <rect/> inside an svg', () => {
    const text = '<div class="scene" id="s">\n  <img id="i" src="a.png">\n  <svg viewBox="0 0 9 9"><rect id="r" x="1"/><path id="p" d="M0 0"/></svg>\n</div>';
    expect(del(text, 'i')).toBe('<div class="scene" id="s">\n  <svg viewBox="0 0 9 9"><rect id="r" x="1"/><path id="p" d="M0 0"/></svg>\n</div>');
    expect(del(text, 'r')).toBe('<div class="scene" id="s">\n  <img id="i" src="a.png">\n  <svg viewBox="0 0 9 9"><path id="p" d="M0 0"/></svg>\n</div>');
  });
  it('removes an element with its children', () => {
    const text = '<div class="scene" id="s">\n  <div id="card"\n    class="c">\n    <h2 id="t">T</h2>\n    <p>body <i>x</i></p>\n  </div>\n  <p id="b">b</p>\n</div>';
    const out = del(text, 'card');
    expect(out).toBe('<div class="scene" id="s">\n  <p id="b">b</p>\n</div>');
    expect(sceneElements(out).map((e) => e.id)).toEqual(['s', 'b']);
  });
  it('is one patch whose inverse is exact on a real scene', () => {
    const text = '  <!-- c -->\n  <div class="scene" id="c3">\n    <div class="eyebrow" id="c3-eye" data-a style="position:absolute;left:120px">Eye</div>\n    <div id="rep">r</div>\n  </div>\n';
    const e = deleteElement(file(text), 'c3-eye');
    expect(e.patches).toHaveLength(1);
    expect(applyPatches(applyPatches(text, e.patches), e.inverse)).toBe(text);
  });
  it('refuses the scene root, unknown ids and duplicate ids', () => {
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    expect(code(() => deleteElement(file('<div class="scene center" id="s"><p id="a">a</p></div>'), 's'))).toBe('scene-root');
    expect(code(() => deleteElement(file('<div class="scene" id="s"><p id="a">a</p></div>'), 'b'))).toBe('no-element');
    expect(code(() => deleteElement(file('<div class="scene" id="s"><p id="a">a</p><p id="a">b</p></div>'), 'a'))).toBe('duplicate-element');
  });
  it('refuses an element that contains a scene root', () => {
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    const text = '<section id="w">\n  <div class="scene" id="s"><p id="a">a</p></div>\n</section>';
    expect(code(() => deleteElement(file(text), 'w'))).toBe('scene-root');
    expect(code(() => deleteElement(file('<div id="w"><div><div class="scene" id="s">in</div></div></div>'), 'w'))).toBe('scene-root');
    expect(del(text, 'a')).toBe('<section id="w">\n  <div class="scene" id="s"></div>\n</section>');
  });
  it('refuses a misnested element whose source range does not match its subtree', () => {
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    expect(code(() => deleteElement(file('<div class="scene" id="s"><b id="x"><i>q</b>z</i></div>'), 'x'))).toBe('misnested');
    expect(code(() => deleteElement(file('<div class="scene" id="s"><i id="y">q<b>r</i>z</b></div>'), 'y'))).toBe('misnested');
    expect(del('<div class="scene" id="s"><b id="x"><i>q</i></b>z</div>', 'x')).toBe('<div class="scene" id="s">z</div>');
  });
});

describe('reorderElement', () => {
  const three = '<div id="s" class="scene">\n  <p id="a">A</p>\n  <div id="b"\n    class="x">B</div>\n  <img id="c">\n</div>\n';
  const order = (text: string) => sceneElements(text).filter((e) => e.parent === 0).map((e) => e.id).join('');
  const move = (text: string, id: string, to: StackTo) => {
    const e = reorderElement(file(text), id, to);
    expect(e.patches.length).toBeLessThanOrEqual(2);
    const out = applyPatches(text, e.patches);
    expect(applyPatches(out, e.inverse)).toBe(text);
    return out;
  };
  it('moves own-line siblings in the four directions and to an index, keeping indentation', () => {
    expect(move(three, 'a', 'front')).toBe('<div id="s" class="scene">\n  <div id="b"\n    class="x">B</div>\n  <img id="c">\n  <p id="a">A</p>\n</div>\n');
    expect(order(move(three, 'c', 'back'))).toBe('cab');
    expect(move(three, 'c', 'back')).toBe('<div id="s" class="scene">\n  <img id="c">\n  <p id="a">A</p>\n  <div id="b"\n    class="x">B</div>\n</div>\n');
    expect(order(move(three, 'a', 'forward'))).toBe('bac');
    expect(order(move(three, 'c', 'backward'))).toBe('acb');
    expect(order(move(three, 'a', { index: 1 }))).toBe('bac');
    expect(order(move(three, 'c', { index: 0 }))).toBe('cab');
    expect(order(move(three, 'b', { index: 2 }))).toBe('acb');
  });
  it('keeps each line\'s own indentation when siblings are indented differently', () => {
    const text = '<div id="s">\n  <p id="a">A</p>\n    <p id="b">B</p>\n</div>';
    expect(move(text, 'a', 'forward')).toBe('<div id="s">\n    <p id="b">B</p>\n  <p id="a">A</p>\n</div>');
  });
  it('moves siblings that share one line, keeping the separators', () => {
    const text = '<div id="s"><b id="a">A</b> <i id="b">B</i>  <u id="c">C</u></div>';
    expect(move(text, 'a', 'front')).toBe('<div id="s"><i id="b">B</i>  <u id="c">C</u> <b id="a">A</b></div>');
    expect(move(text, 'c', 'back')).toBe('<div id="s"><u id="c">C</u>  <b id="a">A</b> <i id="b">B</i></div>');
    expect(move(text, 'b', 'forward')).toBe('<div id="s"><b id="a">A</b> <u id="c">C</u>  <i id="b">B</i></div>');
    expect(order(move(text, 'b', 'backward'))).toBe('bac');
    expect(order(move(text, 'a', { index: 1 }))).toBe('bac');
  });
  it('returns an empty edit at the edge', () => {
    for (const [id, to] of [['c', 'front'], ['c', 'forward'], ['a', 'back'], ['a', 'backward'], ['b', { index: 1 }]] as const) {
      expect(reorderElement(file(three), id, to)).toEqual({ patches: [], inverse: [] });
    }
    expect(reorderElement(file(three), 's', 'front')).toEqual({ patches: [], inverse: [] });
  });
  it('refuses an out-of-range index, an unknown direction and an unknown id', () => {
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    expect(code(() => reorderElement(file(three), 'a', { index: 3 }))).toBe('bad-index');
    expect(code(() => reorderElement(file(three), 'a', { index: -1 }))).toBe('bad-index');
    expect(code(() => reorderElement(file(three), 'a', { index: 0.5 }))).toBe('bad-index');
    expect(code(() => reorderElement(file(three), 'a', 'up' as never))).toBe('bad-order');
    expect(code(() => reorderElement(file(three), 'z', 'front'))).toBe('no-element');
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(code(() => reorderElement(file(three), 'a', key as never))).toBe('bad-order');
    }
    expect(code(() => reorderElement(file(three), 'a', null as never))).toBe('bad-order');
    expect(code(() => reorderElement(file(three), 'a', 3 as never))).toBe('bad-order');
  });
  it('refuses siblings whose source order is not their DOM order (foster parenting)', () => {
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    const text = '<div id="s"><table id="t"><p id="a">A</p><tr><td>x</td></tr></table></div>';
    expect(code(() => reorderElement(file(text), 't', 'back'))).toBe('not-reorderable');
    expect(code(() => reorderElement(file(text), 'a', 'forward'))).toBe('not-reorderable');
  });
  it('keeps text, comments and stray end tags between siblings in place', () => {
    const text = '<div><i id="a"></i>one<i id="b"></i>two<i id="c"></i></div>';
    expect(move(text, 'a', 'front')).toBe('<div>one<i id="b"></i>two<i id="c"></i><i id="a"></i></div>');
    expect(move(text, 'c', 'back')).toBe('<div><i id="c"></i><i id="a"></i>one<i id="b"></i>two</div>');
    const own = '<div id="s">\n  <p id="a">A</p>\n  <!-- one -->\n  <p id="b">B</p>\n  <p id="c">C</p>\n</div>';
    expect(move(own, 'a', 'front')).toBe('<div id="s">\n  <!-- one -->\n  <p id="b">B</p>\n  <p id="c">C</p>\n  <p id="a">A</p>\n</div>');
    expect(move(own, 'b', 'back')).toBe('<div id="s">\n  <p id="b">B</p>\n  <p id="a">A</p>\n  <!-- one -->\n  <p id="c">C</p>\n</div>');
    const stray = '<div id="s"><p id="a">A<div id="b">B</div></p><i id="c"></i></div>';
    const out = move(stray, 'c', 'back');
    expect(out).toBe('<div id="s"><i id="c"></i><p id="a">A<div id="b">B</div></p></div>');
    expect(sceneElements(out).length).toBe(sceneElements(stray).length);
  });
  it('round trips every move exactly (property)', () => {
    const sep = fc.constantFrom('\n  ', ' ', '', '\n\t', '\n  <!-- c# -->\n  ', 't#', ' t# ', '\n  t#\n  ');
    // the non-element content in order, whitespace aside: a move must not change it
    const between = (text: string) => {
      const kids = sceneElements(text).filter((e) => e.parent === 0);
      const s = sceneElements(text)[0]!.loc.startTag!.endOffset;
      const cuts = [s, ...kids.flatMap((k) => [k.loc.startOffset, k.loc.endOffset]), text.lastIndexOf('</div>')];
      return cuts.flatMap((c, i) => (i % 2 ? [] : [text.slice(c, cuts[i + 1]).replace(/\s+/g, '')])).join('');
    };
    const kid = fc.constantFrom('<p>x</p>', '<img>', '<svg><rect/></svg>', '<div\n  class="k">y\n</div>');
    const to = fc.oneof(fc.constantFrom<StackTo>('front', 'back', 'forward', 'backward'), fc.nat(3).map((index) => ({ index })));
    fc.assert(fc.property(fc.array(fc.tuple(sep, kid), { minLength: 1, maxLength: 4 }), sep, fc.nat(3), to, (kids, tail, pick, t) => {
      const text = `<div id="s">${kids.map(([w, k], i) => w.replace('#', String(i)) + k.replace(/^<(\w+)/, `<$1 id="k${i}"`)).join('')}${tail.replace('#', 'z')}</div>\n`;
      const id = `k${pick % kids.length}`;
      if (typeof t === 'object' && t.index >= kids.length) return;
      const out = move(text, id, t);
      const ids = sceneElements(out).filter((e) => e.parent === 0).map((e) => e.id);
      expect([...ids].sort()).toEqual(kids.map((_, i) => `k${i}`).sort());
      expect(between(out)).toBe(between(text));
    }), { numRuns: 300 });
  });
});
