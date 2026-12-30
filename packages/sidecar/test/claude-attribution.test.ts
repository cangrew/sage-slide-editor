// Scene attribution (F4.4): which id'd elements a Claude turn added, removed or changed, on
// the issta26 tools scene.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sceneChanges } from '../src/claude/attribution.ts';
import { FIXTURE } from './helpers.ts';

const TOOLS = fs.readFileSync(path.join(FIXTURE, 'scenes/tools.html'), 'utf8');
const EYE = '<div class="eyebrow" id="c5-eye" data-a style="position:absolute;left:120px;top:60px">Five repair techniques</div>';

/** TOOLS with `from` replaced once by `to` (fails loudly when `from` is not in the scene). */
function edited(from: string, to: string): string {
  expect(TOOLS).toContain(from);
  return TOOLS.replace(from, to);
}

describe('sceneChanges', () => {
  it('reports nothing for identical text', () => {
    expect(sceneChanges(TOOLS, TOOLS)).toEqual([]);
  });

  it('reports an added div with an id, and not its parent', () => {
    const after = edited(EYE, `${EYE}\n    <div id="demo-note">A note</div>`);
    expect(sceneChanges(TOOLS, after)).toEqual([{ id: 'demo-note', change: 'added', made: null }]);
  });

  it('reports only the child when a child text changes', () => {
    const after = edited('>Five repair techniques<', '>Five tools<');
    expect(sceneChanges(TOOLS, after)).toEqual([{ id: 'c5-eye', change: 'changed', made: null }]);
  });

  it('rolls an element without an id up to its nearest id\'d ancestor', () => {
    const after = edited('<h4>Each bug, five tools</h4>', '<h4>Each bug, six tools</h4>');
    expect(sceneChanges(TOOLS, after)).toEqual([{ id: 'tin', change: 'changed', made: null }]);
  });

  it('reports a deleted element and its id\'d descendants', () => {
    const start = TOOLS.indexOf('<div class="toolcard" id="tc-rr"');
    const end = TOOLS.indexOf('<div class="toolcard"', start + 1);
    const after = TOOLS.slice(0, start) + TOOLS.slice(end);
    expect(sceneChanges(TOOLS, after)).toEqual([
      { id: 'tc-rr', change: 'removed', made: null },
      { id: 'm-rr', change: 'removed', made: null },
    ]);
  });

  it('ignores whitespace outside elements', () => {
    const after = `\n\n${TOOLS.replace(/\n {2}<div class="scene"/, '\n\n\n  <div class="scene"')}   \n`;
    expect(sceneChanges(TOOLS, after)).toEqual([]);
  });

  it('reports whitespace inside an element, such as code indentation', () => {
    const after = edited('<span class="loc">  <span class="k">if', '<span class="loc"><span class="k">if');
    expect(sceneChanges(TOOLS, after)).toEqual([{ id: 'tin', change: 'changed', made: null }]);
  });

  it('reports a duplicated id once, and an unchanged duplicate not at all', () => {
    const twice = edited(EYE, `${EYE}\n    ${EYE}`);
    expect(sceneChanges(TOOLS, twice)).toEqual([{ id: 'c5-eye', change: 'changed', made: null }]);
    expect(sceneChanges(twice, twice)).toEqual([]);
    expect(sceneChanges(twice, TOOLS)).toEqual([{ id: 'c5-eye', change: 'changed', made: null }]);
  });

  it('reports the data-made value of added, changed and removed elements', () => {
    const made = edited(EYE, `${EYE}\n    <div id="note" data-made="claude">Hi</div>`);
    expect(sceneChanges(TOOLS, made)).toEqual([{ id: 'note', change: 'added', made: 'claude' }]);
    expect(sceneChanges(made, TOOLS)).toEqual([{ id: 'note', change: 'removed', made: 'claude' }]);
    const retext = made.replace('>Hi</div>', '>Hello</div>');
    expect(sceneChanges(made, retext)).toEqual([{ id: 'note', change: 'changed', made: 'claude' }]);
  });

  it('reports a change of inline spacing beside an id\'d child, but not reindenting', () => {
    const before = '<div id="p">a <b id="x">1</b> c</div>';
    expect(sceneChanges(before, '<div id="p">a<b id="x">1</b>c</div>')).toEqual([{ id: 'p', change: 'changed', made: null }]);
    expect(sceneChanges(before, '<div id="p">a   <b id="x">1</b>  c</div>')).toEqual([]);
    const block = '<div id="p">\n  <b id="x">1</b>\n</div>';
    expect(sceneChanges(block, '<div id="p">\n      <b id="x">1</b>\n    </div>')).toEqual([]);
    expect(sceneChanges(block, '<div id="p"><b id="x">1</b></div>')).toEqual([]);
  });

  it('does not let source text forge the marker of a masked child', () => {
    const before = '<div id="p"><i id="a">1</i></div><div id="q"></div>';
    const after = '<div id="p"><#a></div><div id="q"><i id="a">1</i></div>';
    expect(sceneChanges(before, after)).toEqual([
      { id: 'p', change: 'changed', made: null },
      { id: 'q', change: 'changed', made: null },
    ]);
  });

  it('reports the data-made value of any occurrence of a duplicated id', () => {
    const before = '<div id="a">1</div><div id="a" data-made="claude">2</div>';
    const after = '<div id="a">1</div><div id="a" data-made="claude">3</div>';
    expect(sceneChanges(before, after)).toEqual([{ id: 'a', change: 'changed', made: 'claude' }]);
  });

  it('keeps a change to a foster parented element off its owner', () => {
    const table = (x: string, y: string) => `<table><tr><td id="c">${x}</td></tr><span id="b">${y}</span></table>`;
    expect(sceneChanges(table('x', 'y'), table('X', 'y'))).toEqual([{ id: 'c', change: 'changed', made: null }]);
    expect(sceneChanges(table('x', 'y'), table('x', 'Y'))).toEqual([{ id: 'b', change: 'changed', made: null }]);
  });

  it('diffs a large flat scene without rescanning it per element', () => {
    // A rescan per id'd element took over a second here; one pass takes about a tenth of that.
    const count = 10000;
    const scene = (last: string) => Array.from({ length: count }, (_, i) => `<div id="e${i}">${i === count - 1 ? last : `t${i}`}</div>`).join('');
    const started = performance.now();
    expect(sceneChanges(scene('a'), scene('b'))).toEqual([{ id: `e${count - 1}`, change: 'changed', made: null }]);
    expect(performance.now() - started).toBeLessThan(600);
  });
});
