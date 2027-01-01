// Element addresses (the canvas's drill-down into elements without an id): parsing, resolving
// against the source with the sibling signature, the recording key, and assigning a readable
// unique id with a one-insertion change.
import { describe, expect, it } from 'vitest';
import { assignId, isAddress, newIdFor, parseAddress, resolveAddress, setText } from '../src/edit-html.ts';
import { sceneElements } from '../src/html.ts';
import { parseHTML } from 'linkedom';
import { elementKey } from '../src/record.ts';

const CARD = `<div class="scene" id="c4">
  <div class="impl c3" id="g1" data-a style="left:120px"><div class="n">PDF</div><div class="t">PDF benchmark</div><div class="d">UW, <b>125</b> PDFs.</div><div class="mini"><div class="ico">detects</div></div></div>
  <p class="sub">first</p>
  <!-- a comment -->
  <p class="sub">second</p>
  <p>no class</p>
</div>`;
const file = (text: string) => ({ path: 'scenes/c4.html', text });

describe('element addresses', () => {
  it('parses addresses and tells them from ids', () => {
    expect(isAddress('g1')).toBe(false);
    expect(isAddress('g1>div.t')).toBe(true);
    expect(parseAddress('g1>div.mini>div.ico:2')).toEqual({ base: 'g1', steps: [{ tag: 'div', cls: 'mini', n: 0 }, { tag: 'div', cls: 'ico', n: 2 }] });
    expect(parseAddress('g1')).toBeNull();
    expect(parseAddress('>div')).toBeNull();
    expect(parseAddress('g1>DIV!')).toBeNull();
  });

  it('records parent links in sceneElements', () => {
    const els = sceneElements(CARD);
    const t = els.findIndex((e) => e.attrs.get('class') === 't');
    expect(els[els[t]!.parent]!.id).toBe('g1');
    expect(els[0]!.parent).toBe(-1);
  });

  it('resolves by tag, first class and position among like siblings, with the recording key', () => {
    const f = file(CARD);
    const t = resolveAddress(f, 'g1>div.t');
    expect(CARD.slice(t.el.loc.startOffset, t.el.loc.endOffset)).toBe('<div class="t">PDF benchmark</div>');
    expect(t.key).toBe('#g1/1');
    expect(resolveAddress(f, 'g1>div.mini>div.ico').key).toBe('#g1/3/0');
    const second = resolveAddress(f, 'c4>p.sub:1');
    expect(CARD.slice(second.el.loc.startOffset, second.el.loc.endOffset)).toBe('<p class="sub">second</p>');
    expect(second.key).toBe('#c4/2');
    expect(resolveAddress(f, 'c4>p').key).toBe('#c4/3');
  });

  it('refuses addresses the source does not have (generated at runtime, or stale)', () => {
    const f = file(CARD);
    expect(() => resolveAddress(f, 'g1>div.x')).toThrow(expect.objectContaining({ code: 'stale-path' }));
    expect(() => resolveAddress(f, 'c4>p.sub:2')).toThrow(expect.objectContaining({ code: 'stale-path' }));
    expect(() => resolveAddress(f, 'c4>div.impl')).toThrow(/has the id #g1/);
    expect(() => resolveAddress(f, 'zz>div')).toThrow(expect.objectContaining({ code: 'no-element' }));
    expect(() => resolveAddress(f, 'bad')).toThrow(expect.objectContaining({ code: 'bad-address' }));
  });

  it('assigns a readable unique id by inserting one attribute', () => {
    expect(newIdFor('g1>div.t', new Set())).toBe('g1-t');
    expect(newIdFor('g1>div.t', new Set(['g1-t', 'g1-t-2']))).toBe('g1-t-3');
    expect(newIdFor('c4>p', new Set())).toBe('c4-p');
    const r = assignId(file(CARD), 'g1>div.t', new Set(['g1', 'c4']));
    expect(r.id).toBe('g1-t');
    expect(r.key).toBe('#g1/1');
    expect(r.scene.text).toBe(CARD.replace('<div class="t">', '<div id="g1-t" class="t">'));
    // the op then runs on the new id
    const e = setText(r.scene, r.id, 'Scholarly PDFs');
    expect(e.patches).toHaveLength(1);
  });

  it('resolves steps into SVG, where parse5 keeps camelCase tag names', () => {
    const svg = file(`<div class="scene" id="d1">
  <div id="need1"><svg viewBox="0 0 10 10"><rect x="1"/><rect x="2"/><rect x="3"/><circle r="1"/></svg><b>x</b></div>
  <svg id="fig"><defs><linearGradient id="lg"><stop offset="0"/></linearGradient><linearGradient><stop offset="1"/></linearGradient></defs><foreignObject width="9"><div class="t">hi</div></foreignObject></svg>
</div>`);
    const rect = resolveAddress(svg, 'need1>svg>rect:2');
    expect(svg.text.slice(rect.el.loc.startOffset, rect.el.loc.endOffset)).toBe('<rect x="3"/>');
    expect(rect.key).toBe('#need1/0/2');
    expect(() => resolveAddress(svg, 'fig>defs>lineargradient')).toThrow(/has the id #lg/);
    expect(resolveAddress(svg, 'fig>defs>lineargradient:1').key).toBe('#fig/0/1');
    expect(resolveAddress(svg, 'lg>stop').key).toBe('#lg/0');
    expect(resolveAddress(svg, 'fig>defs>lineargradient:1>stop').key).toBe('#fig/0/1/0');
    expect(resolveAddress(svg, 'fig>foreignobject').key).toBe('#fig/1');
    expect(resolveAddress(svg, 'fig>foreignobject>div.t').key).toBe('#fig/1/0');
    // the same elements keyed by record.ts under linkedom, so the two key computations agree
    const { document } = parseHTML(`<div class="stage">${svg.text}</div>`);
    const stage = document.querySelector('.stage')!;
    const recorded = (sel: string) => elementKey(document.querySelector(sel)!, stage);
    expect(recorded('#need1 rect:nth-of-type(3)')).toBe(rect.key);
    expect(recorded('#fig linearGradient:not([id])')).toBe(resolveAddress(svg, 'fig>defs>lineargradient:1').key);
    expect(recorded('#lg stop')).toBe(resolveAddress(svg, 'lg>stop').key);
    expect(recorded('#fig linearGradient:not([id]) stop')).toBe(resolveAddress(svg, 'fig>defs>lineargradient:1>stop').key);
    expect(recorded('#fig foreignObject')).toBe(resolveAddress(svg, 'fig>foreignobject').key);
    expect(recorded('#fig .t')).toBe(resolveAddress(svg, 'fig>foreignobject>div.t').key);
    // the step grammar stays lowercase, as canvas.js addressOf writes it
    expect(parseAddress('fig>foreignObject')).toBeNull();
    const r = assignId(svg, 'need1>svg>rect:2', new Set(['need1']));
    expect(r.id).toBe('need1-rect');
    expect(r.scene.text).toBe(svg.text.replace('<rect x="3"/>', '<rect id="need1-rect" x="3"/>'));
  });
});
