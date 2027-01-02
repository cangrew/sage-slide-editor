// Adversarial cases for the diagram ops (C4.12): setSvgAttrs, insertSvgElement and deleteSvgParts
// refuse hostile tags, handler and link attributes, script and url() values, oversized values and
// oversized ops, each with its EditError code, and leave the scene text as it was.
import { describe, expect, it } from 'vitest';
import { deleteSvgParts, insertSvgElement, setSvgAttrs, type SvgAttrValue } from '../src/edit.ts';
import type { SourceFile } from '../src/load.ts';
import { EditError } from '../src/patch.ts';

const HOSTILE = ['script', 'foreignObject', 'iframe', 'a', 'use', 'image', 'animate', 'set', 'style',
  'feImage', 'textPath', 'mpath', 'animateMotion', 'animateTransform', 'discard'];
const SCENE = `<div id="d1"><svg id="s1" viewBox="0 0 100 100"><g id="g1"><rect id="r1" x="1" y="1" width="9" height="9"/></g>`
  + HOSTILE.map((t) => `<${t} id="h-${t}"></${t}>`).join('') + `<a id="l"><rect id="r2"/><g id="g2"></g></a>`
  + `<a id="l2" href="javascript:alert(1)"><svg id="inner"><g id="ig"><rect id="ir"/></g></svg></a></svg></div>`;
const scene = (): SourceFile => ({ path: 'scenes/sec.html', text: SCENE });

/** Runs `op` on a fresh scene and returns the EditError code, checking the scene text is untouched. */
function refusal(op: (s: SourceFile) => unknown): string {
  const s = scene();
  try { op(s); } catch (e) {
    expect(s.text).toBe(SCENE);
    if (e instanceof EditError) return e.code;
    throw e;
  }
  throw new Error('the op was not refused');
}

const NUMERIC = ['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2', 'stroke-width', 'stroke-dashoffset',
  'font-size', 'opacity', 'fill-opacity', 'stroke-opacity', 'data-gap', 'stroke-dasharray'];
/** 32 allowlisted attributes with valid values, the most one op takes. */
const FULL: Record<string, SvgAttrValue> = {
  ...Object.fromEntries(NUMERIC.map((n) => [n, 1])), fill: '#000', stroke: '#000', points: '0 0', d: 'M0 0', transform: 'scale(1)',
  'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'font-weight': 'bold', 'text-anchor': 'start', 'data-made': 'app', 'data-from': 'r1',
};
const LONG = 'M0 0' + ' L1 1'.repeat(1000);

/** Hostile attribute sets, each with the code both setSvgAttrs and insertSvgElement give. */
const ATTRS: [string, Record<string, SvgAttrValue>, string][] = [
  ['onclick', { onclick: 'x()' }, 'bad-attr'],
  ['ONLOAD in upper case', { ONLOAD: 'x()' }, 'bad-attr'],
  ['onmouseover null', { onmouseover: null }, 'bad-attr'],
  ['href', { href: '#r1' }, 'bad-attr'],
  ['xlink:href', { 'xlink:href': '#r1' }, 'bad-attr'],
  ['HREF in upper case', { HREF: 'javascript:alert(1)' }, 'bad-attr'],
  ['style', { style: 'fill:red' }, 'bad-attr'],
  ['fill url(', { fill: 'url(#evil)' }, 'bad-value'],
  ['stroke spaced url (', { stroke: 'url (https://x.test/a.svg)' }, 'bad-value'],
  ['stroke URL( in upper case', { stroke: 'URL(#g)' }, 'bad-value'],
  ['data-route javascript:', { 'data-route': 'javascript:alert(1)' }, 'bad-value'],
  ['data-head split JaVa Script:', { 'data-head': ' JaVa Script:alert(1)' }, 'bad-value'],
  ['d over 4096 characters', { d: LONG }, 'bad-value'],
  ['points over 4096 characters', { points: '1,1 '.repeat(1100) }, 'bad-value'],
  ['33 attributes', { ...FULL, 'data-route': 'elbow' }, 'too-many-attrs'],
  ['33 attributes, one a handler (counted first)', { onclick: 'x()', ...FULL }, 'too-many-attrs'],
];

describe('setSvgAttrs refuses hostile writes', () => {
  it.each(ATTRS)('%s', (_name, attrs, code) => {
    expect(refusal((s) => setSvgAttrs(s, 'r1', attrs))).toBe(code);
  });

  it.each(HOSTILE)('an existing <%s> target', (tag) => {
    expect(refusal((s) => setSvgAttrs(s, `h-${tag}`, { x: 1 }))).toBe('bad-tag');
  });

  it.each(['r2', 'ir'])('a target inside an <a>, past a nested svg too (#%s)', (id) => {
    expect(refusal((s) => setSvgAttrs(s, id, { x: 1 }))).toBe('bad-tag');
  });

  it('accepts 32 attributes', () => {
    expect(Object.keys(FULL)).toHaveLength(32);
    expect(() => setSvgAttrs(scene(), 'r1', FULL)).not.toThrow();
  });
});

describe('insertSvgElement refuses hostile parts', () => {
  it.each([...HOSTILE, 'SCRIPT'])('the tag <%s>', (tag) => {
    expect(refusal((s) => insertSvgElement(s, { parent: 'g1', tag }))).toBe('bad-tag');
  });

  // An <svg> is refused as a tag where wire layers are not insertable; where they are (C4.8),
  // one with no id is bad-value and one under an svg or g parent is bad-parent.
  it('an <svg> with no id, or under an svg or g parent', () => {
    expect(['bad-tag', 'bad-value']).toContain(refusal((s) => insertSvgElement(s, { parent: 'd1', tag: 'svg', attrs: { class: 'x-wires' } })));
    for (const parent of ['g1', 's1']) {
      expect(['bad-tag', 'bad-parent']).toContain(refusal((s) => insertSvgElement(s, { parent, tag: 'svg', attrs: { id: 'w9', class: 'x-wires' } })));
    }
  });

  it.each(ATTRS)('%s', (_name, attrs, code) => {
    expect(refusal((s) => insertSvgElement(s, { parent: 'g1', tag: 'rect', attrs }))).toBe(code);
  });

  it.each(HOSTILE)('a <%s> parent', (tag) => {
    expect(refusal((s) => insertSvgElement(s, { parent: `h-${tag}`, tag: 'rect' }))).toBe('bad-tag');
  });

  it.each(['g2', 'ig', 'inner'])('a parent inside an <a>, past a nested svg too (#%s)', (parent) => {
    expect(refusal((s) => insertSvgElement(s, { parent, tag: 'rect' }))).toBe('bad-tag');
  });

  it('refuses text over 4096 characters, and an id or class that carries markup', () => {
    expect(refusal((s) => insertSvgElement(s, { parent: 'g1', tag: 'text', text: 'x'.repeat(4097) }))).toBe('bad-value');
    expect(refusal((s) => insertSvgElement(s, { parent: 'g1', tag: 'rect', attrs: { id: 'a" onload="x()' } }))).toBe('bad-value');
    expect(refusal((s) => insertSvgElement(s, { parent: 'g1', tag: 'rect', attrs: { class: 'a"><script>' } }))).toBe('bad-value');
  });
});

describe('deleteSvgParts refuses hostile parts', () => {
  it.each(HOSTILE)('a <%s> part', (tag) => {
    expect(refusal((s) => deleteSvgParts(s, [`h-${tag}`]))).toBe('bad-tag');
    expect(refusal((s) => deleteSvgParts(s, ['r1', `h-${tag}`]))).toBe('bad-tag');
  });

  it('refuses no keys, over 200 keys and the html around the svg', () => {
    expect(refusal((s) => deleteSvgParts(s, []))).toBe('no-keys');
    expect(refusal((s) => deleteSvgParts(s, Array.from({ length: 201 }, () => 'r1')))).toBe('too-many-keys');
    expect(refusal((s) => deleteSvgParts(s, ['d1']))).toBe('not-svg');
  });
});
