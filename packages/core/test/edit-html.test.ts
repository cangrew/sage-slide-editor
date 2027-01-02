// Source-edit round trips on scene HTML with deliberately odd formatting (PLAN 12.2): only
// bytes inside the target range change, and apply-then-inverse restores the original.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { deleteElement, insertChildPatch, insertElement, pasteElement, pasteIds, patchStyle, reorderElement, setArrow, setAttr, setStyle, setText, styleInRange, type StackTo } from '../src/edit-html.ts';
import { readArrow, template } from '../src/primitives.ts';
import { parseDecls } from '../src/edit-html.ts';
import { sceneElements } from '../src/html.ts';
import { checkFragment } from '../src/safe-html.ts';
import { applyPatches, makeEdit, type Edit } from '../src/patch.ts';
import { ISSTA, REPO } from './helpers.ts';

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
  it('writes rotate in degrees: a number gets a deg unit, a deg string is kept, null removes', () => {
    const text = '<div id="T" style="left:1px">a</div>';
    expect(applyPatches(text, setStyle(file(text), 'T', { rotate: 15 }).patches)).toBe('<div id="T" style="left:1px;rotate:15deg">a</div>');
    expect(applyPatches(text, setStyle(file(text), 'T', { rotate: -22.5 }).patches)).toBe('<div id="T" style="left:1px;rotate:-22.5deg">a</div>');
    expect(applyPatches(text, setStyle(file(text), 'T', { rotate: '45deg' }).patches)).toBe('<div id="T" style="left:1px;rotate:45deg">a</div>');
    const rotated = '<div id="T" style="left:1px;rotate:30deg">a</div>';
    expect(applyPatches(rotated, setStyle(file(rotated), 'T', { rotate: null }).patches)).toBe(text);
    expect(applyPatches(rotated, setStyle(file(rotated), 'T', { rotate: 90 }).patches)).toBe('<div id="T" style="left:1px;rotate:90deg">a</div>');
  });
  it('refuses rotate out of -360 to 360 and strings that are not a plain deg value', () => {
    const text = '<div id="T">a</div>';
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    for (const rotate of [361, -360.5, '720deg', '-361deg', '15', '0.5turn', '1rad', '15 deg', 'var(--r)', 'x 15deg', '1e1deg', 'calc(1deg)', '\u3000 15deg', '\u00a015deg', '15deg\ufeff']) {
      expect(code(() => setStyle(file(text), 'T', { rotate }))).toBe('bad-style');
    }
    for (const rotate of [360, -360, 0, '-360deg', '.5deg', ' 12.25deg ']) {
      expect(code(() => setStyle(file(text), 'T', { rotate }))).toBeUndefined();
    }
    expect(styleInRange('rotate', 400)).toBe(false);
    expect(styleInRange('rotate', '15deg')).toBe(true);
  });
  it('round trips rotate byte-identically (the inverse restores the bytes; so does removing it)', () => {
    const styled = ['<div id="T" style="left:1px">a</div>', '<div id="T" style="left: 4px; top: 2px">a</div>', "<div id='T' style='opacity:.5'>a</div>",
      '<div id="T" style="left:1px;\r\n top:2px">a</div>'];
    fc.assert(fc.property(fc.constantFrom(...styled, '<div id="T">a</div>', '<div id="T" style="font-family:&quot;A&quot;">a</div>'), fc.integer({ min: -360, max: 360 }), (text, deg) => {
      const e = setStyle(file(text), 'T', { rotate: deg });
      const once = applyPatches(text, e.patches);
      expect(once).toContain(`rotate${once.includes('rotate: ') ? ': ' : ':'}${deg}deg`);
      expect(applyPatches(once, e.inverse)).toBe(text);
      if (!styled.includes(text)) return;
      expect(applyPatches(once, setStyle(file(once), 'T', { rotate: null }).patches)).toBe(text);
    }));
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
  it('refuses event handlers and srcdoc in any case', () => {
    for (const n of ['onclick', 'ONLOAD', 'onMouseOver', 'srcdoc', 'SrcDoc']) {
      expect(() => setAttr(file('<p id="a">x</p>'), 'a', n, 'v')).toThrow(expect.objectContaining({ code: 'unsafe-attr' }));
    }
  });
  it('refuses script URLs in URL attributes', () => {
    const urls = [' JaVaScript:alert(1)', '\x01\tjavascript:x', 'java\tscript:x', 'VBScript:x', 'data:text/html,<b>', ' DATA:TEXT/HTML;base64,x'];
    for (const n of ['src', 'href', 'xlink:href', 'poster', 'action', 'formaction', 'HREF']) {
      for (const u of urls) expect(() => setAttr(file('<a id="a">x</a>'), 'a', n, u)).toThrow(expect.objectContaining({ code: 'unsafe-attr' }));
    }
  });
  it('still accepts asset URLs, data-name and harmless values', () => {
    expect(setAttr(file('<img id="a">'), 'a', 'src', 'assets/a.png').patches).toHaveLength(1);
    expect(setAttr(file('<p id="a">x</p>'), 'a', 'data-name', 'Title card').patches).toHaveLength(1);
    expect(setAttr(file('<img id="a">'), 'a', 'src', 'data:image/png;base64,AA').patches).toHaveLength(1);
    expect(setAttr(file('<p id="a">x</p>'), 'a', 'title', 'javascript:is fine as text').patches).toHaveLength(1);
  });
  it('quotes an unquoted value that holds a character reference', () => {
    const scene = file('<a id="a" href=x>x</a>');
    const out = applyPatches(scene.text, setAttr(scene, 'a', 'href', '&#106;avascript:x').patches);
    expect(out).toBe('<a id="a" href="&amp;#106;avascript:x">x</a>');
    expect(sceneElements(out)[0]!.attrs.get('href')).toBe('&#106;avascript:x');
    expect(applyPatches(scene.text, setAttr(scene, 'a', 'href', 'b.html').patches)).toBe('<a id="a" href=b.html>x</a>');
  });
  it('refuses data: URLs whose MIME type renders script, with whitespace around it', () => {
    for (const u of ['data: text/html,<script>x</script>', 'data:\ttext/html ,x', 'data:image/svg+xml,<svg onload=x>', 'DATA:Application/XHTML+XML;base64,x', 'data:text/xml,x', 'data:application/xml,x']) {
      expect(() => setAttr(file('<iframe id="a"></iframe>'), 'a', 'src', u)).toThrow(expect.objectContaining({ code: 'unsafe-attr' }));
    }
    expect(setAttr(file('<img id="a">'), 'a', 'src', 'data: image/jpeg;base64,AA').patches).toHaveLength(1);
  });
  it('refuses script URLs in SVG animation values', () => {
    for (const [n, v] of [['to', 'javascript:x'], ['from', ' JavaScript:x'], ['values', 'a.html; javascript:x'], ['VALUES', 'javascript:x']] as const) {
      expect(() => setAttr(file('<set id="a"/>'), 'a', n, v)).toThrow(expect.objectContaining({ code: 'unsafe-attr' }));
    }
    expect(setAttr(file('<animate id="a"/>'), 'a', 'values', '0;1;0').patches).toHaveLength(1);
    expect(setAttr(file('<set id="a"/>'), 'a', 'to', '#b').patches).toHaveLength(1);
  });
  it('refuses unsafe style and paint CSS and data script URLs', () => {
    for (const [n, v] of [['style', 'background:url(https://evil.example/x)'], ['style', 'color:\\72ed'], ['data', 'javascript:x'],
      ['fill', '\\75rl(https://evil.example/#a)'], ['stroke', 'u\\rl(https://e/#a)'], ['mask', 'image-set("https://e/x.png")'],
      ['style', 'background:url("assets/a/*"),url(https://evil.example/x),url("*/")']] as const) {
      expect(() => setAttr(file('<p id="a">x</p>'), 'a', n, v), `${n}=${v}`).toThrow(expect.objectContaining({ code: 'unsafe-attr' }));
    }
    expect(setAttr(file('<rect id="a"/>'), 'a', 'fill', 'url(#g)').patches).toHaveLength(1);
    expect(setAttr(file('<p id="a">x</p>'), 'a', 'style', 'background:url(assets/a.png)').patches).toHaveLength(1);
  });
  it('removes an existing event handler or srcdoc', () => {
    expect(setAttr(file('<p id="a" onclick="x">x</p>'), 'a', 'onclick', null).patches).toHaveLength(1);
    expect(setAttr(file('<iframe id="a" srcdoc="x"></iframe>'), 'a', 'srcdoc', null).patches).toHaveLength(1);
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

describe('pasteElement', () => {
  const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
  const caught = (fn: () => unknown) => { try { fn(); } catch (e) { return e as { code?: string; message: string }; } throw new Error('no throw'); };
  const tools = () => file(readFileSync(path.join(ISSTA, 'scenes/tools.html'), 'utf8'));
  const paste = (scene: { path: string; text: string }, args: Parameters<typeof pasteElement>[1]) => {
    const e = pasteElement(scene, args);
    const out = applyPatches(scene.text, e.patches);
    expect(applyPatches(out, e.inverse)).toBe(scene.text);
    return { out, el: sceneElements(out).find((x) => x.id === args.id)! };
  };
  const flat = (style = '') => file(`<div class="scene" id="r">\n  <p id="a">a</p>\n</div>`.replace('<p id="a">', `<p id="a"${style}>`));

  it('clones a card with nested ids into its root, renaming each descendant id', () => {
    const scene = tools();
    const card = sceneElements(scene.text).find((x) => x.id === 'tc-rr')!;
    const html = scene.text.slice(card.loc.startOffset, card.loc.endOffset);
    const { out, el } = paste(scene, { id: 'tc-rr-2', root: 'c5', html, dx: 24, dy: 24 });
    const els = sceneElements(out);
    expect(el.attrs.get('class')).toBe('toolcard');
    expect(els[el.parent]!.id).toBe('c5');
    expect(els.filter((x) => x.id === 'm-rr')).toHaveLength(1);
    expect(els.some((x) => x.id === 'tc-rr-2-m-rr')).toBe(true);
  });

  it('offsets left and top, adding them when absent', () => {
    const html = '<div class="x-box" style="position:absolute;left:100px;top:50px;width:10px">x</div>';
    expect(paste(flat(), { id: 'n', root: 'r', html, dx: 24, dy: -10 }).el.attrs.get('style')).toBe('position:absolute;left:124px;top:40px;width:10px');
    expect(paste(flat(), { id: 'n', root: 'r', html: '<div>x</div>', dx: 24, dy: 24 }).el.attrs.get('style')).toBe('left:24px;top:24px');
    expect(paste(flat(), { id: 'n', root: 'r', html: '<div style="left:0">x</div>', dx: 0, dy: 5 }).el.attrs.get('style')).toBe('left:0;top:5px');
    expect(paste(flat(), { id: 'n', root: 'r', html: '<div style="left:10%; top:-2.5px">x</div>', dx: 24, dy: 2 }).el.attrs.get('style')).toBe('left:calc(10% + 24px); top:-0.5px');
    expect(paste(flat(), { id: 'n', root: 'r', html: '<div style="left:5px !important;top:1em!important">x</div>', dx: 3, dy: 2 }).el.attrs.get('style')).toBe('left:8px !important;top:calc(1em + 2px) !important');
    expect(paste(flat(), { id: 'n', root: 'r', html: '<div style="left:+5px;top:1e2px">x</div>', dx: 3, dy: 1 }).el.attrs.get('style')).toBe('left:8px;top:101px');
  });

  it('leaves an empty descendant id as it is', () => {
    const { out } = paste(flat(), { id: 'n', root: 'r', html: '<div><b id="">x</b><i id="">y</i></div>', dx: 0, dy: 0 });
    expect(out).toContain('<b id="">x</b><i id="">y</i>');
    expect(sceneElements(out).some((x) => x.id === 'n-')).toBe(false);
    const taken = file(`<div class="scene" id="r">\n  <p id="n-">a</p>\n</div>`);
    expect(code(() => pasteElement(taken, { id: 'n', root: 'r', html: '<div><b id="">x</b></div>', dx: 0, dy: 0 }))).toBe(undefined);
  });

  it('adds data-made, replaces it, and sets it to claude', () => {
    expect(paste(flat(), { id: 'n', root: 'r', html: '<div>x</div>', dx: 0, dy: 0 }).el.attrs.get('data-made')).toBe('app');
    const made = '<div data-made="claude"><span data-made="claude">x</span></div>';
    const { out, el } = paste(flat(), { id: 'n', root: 'r', html: made, dx: 0, dy: 0 });
    expect(el.attrs.get('data-made')).toBe('app');
    expect(out).toContain('<span data-made="claude">');
    expect(paste(flat(), { id: 'n', root: 'r', html: '<div data-made="app">x</div>', dx: 0, dy: 0, made: 'claude' }).el.attrs.get('data-made')).toBe('claude');
  });

  it('refuses an unsafe fragment, naming the offender', () => {
    for (const [html, offender] of [['<div><iframe></iframe></div>', 'iframe'], ['<div onclick="x()">x</div>', 'onclick'], ['<img src="javascript:alert(1)">', 'javascript:'], ['<div srcdoc="x"></div>', 'srcdoc']] as const) {
      const e = caught(() => pasteElement(flat(), { id: 'n', root: 'r', html, dx: 0, dy: 0 }));
      expect(e.code).toBe('unsafe-html');
      expect(e.message).toContain(offender);
    }
  });

  it('refuses more than one root, no root, loose text, a taken id and a bad root', () => {
    for (const html of ['<p>a</p><p>b</p>', '', 'text', '<p>a</p> tail', '<!-- c --><p>a</p>', '<div><span>x</span>', '<div>x', '<td>x</td>']) {
      expect(code(() => pasteElement(flat(), { id: 'n', root: 'r', html, dx: 0, dy: 0 }))).toBe('unsafe-html');
    }
    expect(caught(() => pasteElement(flat(), { id: 'n', root: 'r', html: '<div><div>x</div>', dx: 0, dy: 0 })).message).toContain('not closed');
    expect(caught(() => pasteElement(flat(), { id: 'n', root: 'r', html: '<td>x</td>', dx: 0, dy: 0 })).message).toContain('in place');
    expect(code(() => pasteElement(flat(), { id: 'n', root: 'r', html: '<img src="assets/a.png">', dx: 0, dy: 0 }))).toBe(undefined);
    expect(code(() => pasteElement(flat(), { id: 'a', root: 'r', html: '<p>x</p>', dx: 0, dy: 0 }))).toBe('duplicate-id');
    expect(code(() => pasteElement(flat(), { id: 'n', root: 'r', html: '<div><b id="a">x</b></div>', dx: 0, dy: 0 }))).toBe(undefined);
    expect(code(() => pasteElement(flat(), { id: 'n', root: 'r', html: '<div><b id="x"></b><i id="x"></i></div>', dx: 0, dy: 0 }))).toBe('duplicate-id');
    expect(code(() => pasteElement(flat(), { id: 'n', root: 'a', html: '<p>x</p>', dx: 0, dy: 0 }))).toBe('no-root');
    expect(code(() => pasteElement(flat(), { id: 'n"', root: 'r', html: '<p>x</p>', dx: 0, dy: 0 }))).toBe('bad-id');
    expect(code(() => pasteElement(flat(), { id: 'n', root: 'r', html: '<p>x</p>', dx: NaN, dy: 0 }))).toBe('bad-style');
  });

  it('quotes a renamed unquoted id, so an encoded one cannot add attributes', () => {
    const html = '<div><b id=a&#32;onclick&#61;alert(1)>x</b></div>';
    const { out } = paste(flat(), { id: 'n', root: 'r', html, dx: 3, dy: 0 });
    const b = sceneElements(out).find((x) => x.tag === 'b')!;
    expect([...b.attrs.keys()]).toEqual(['id']);
    expect(b.id).toBe('n-a onclick=alert(1)');
    expect(checkFragment(out, 'element')).toEqual({ ok: true });
  });

  it('offsets left and top on the raw style text, so entities are not decoded twice', () => {
    // the raw value holds the ';' of '&amp;', so it is no single CSS value and is refused
    const amp = '<div style="left:calc(1px&amp;2px)">x</div>';
    expect(code(() => pasteElement(flat(), { id: 'n', root: 'r', html: amp, dx: 3, dy: 0 }))).toBe('bad-style');
    // a javascript url( behind an entity is refused by the safe-html check before any offset
    const js = '<div style="left:url(javascript&amp;#58alert(1))">x</div>';
    expect(code(() => pasteElement(flat(), { id: 'n', root: 'r', html: js, dx: 3, dy: 0 }))).toBe('unsafe-html');
    // a raw value holding entity text is never moved, so the browser cannot decode it into new CSS
    const ent = '<div style="left:expression&amp;#40alert(1))">x</div>';
    expect(code(() => pasteElement(flat(), { id: 'n', root: 'r', html: ent, dx: 3, dy: 0 }))).toBe('bad-style');
    // with no offset the value is left as written
    expect(checkFragment(paste(flat(), { id: 'n', root: 'r', html: ent, dx: 0, dy: 0 }).out, 'element')).toEqual({ ok: true });
    const quoted = paste(flat(), { id: 'n', root: 'r', html: '<div style="font-family:&quot;A;B&quot;;left:10px">x</div>', dx: 3, dy: 0 });
    expect(quoted.el.attrs.get('style')).toBe('font-family:"A;B";left:13px');
  });

  it('matches the shared id-map fixture', () => {
    const fx = JSON.parse(readFileSync(path.join(REPO, 'tests/edit/paste-id-map.json'), 'utf8')) as { cases: { id: string; html: string; map: [string | null, string][] }[] };
    for (const c of fx.cases) {
      const { out, el } = paste(flat(), { id: c.id, root: 'r', html: c.html, dx: 0, dy: 0 });
      const inside = sceneElements(out).filter((x) => x.loc.startOffset >= el.loc.startOffset && x.loc.startOffset < el.loc.endOffset);
      expect(inside.map((x) => x.id).filter(Boolean)).toEqual(c.map.map(([, n]) => n));
      const before = sceneElements(c.html).map((x) => x.id).filter((x, i) => i === 0 || x);
      expect(before).toEqual(c.map.map(([o]) => o));
    }
  });
});

describe('pasteIds', () => {
  const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return undefined; };

  it('lists the root id, then each remapped descendant id', () => {
    expect(pasteIds('  <div id="card"><p id="t">x</p><b id="">y</b><i>z</i></div>\n', 'pz')).toEqual(['pz', 'pz-t']);
  });

  it('refuses an unsafe or many-rooted fragment as unsafe-html before naming any id', () => {
    expect(code(() => pasteIds('<div><iframe id="eye" srcdoc="x"></iframe></div>', 'c1'))).toBe('unsafe-html');
    expect(code(() => pasteIds('<div></div><span id="eye">x</span>', 'c1'))).toBe('unsafe-html');
    expect(code(() => pasteIds('<div><b id="x"></b><i id="x"></i></div>', 'n'))).toBe('duplicate-id');
  });
});
