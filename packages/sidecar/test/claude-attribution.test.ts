// Scene attribution (F4.4): which id'd elements a Claude turn added, removed or changed, on
// the issta26 tools scene.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { attribute, motionChanges, sceneChanges, spineChanges } from '../src/claude/attribution.ts';
import { FIXTURE } from './helpers.ts';

const TOOLS = fs.readFileSync(path.join(FIXTURE, 'scenes/tools.html'), 'utf8');
const MOTION = fs.readFileSync(path.join(FIXTURE, 'beats/tools.js'), 'utf8');
const SPINE = fs.readFileSync(path.join(FIXTURE, 'talk.json'), 'utf8');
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

/** `text` with `from` replaced once by `to` (fails loudly when `from` is absent). */
function swapped(text: string, from: string, to: string): string {
  expect(text).toContain(from);
  return text.replace(from, to);
}

describe('motionChanges', () => {
  it('reports nothing for identical text', () => {
    expect(motionChanges(MOTION, MOTION)).toEqual([]);
  });

  it('reports only the beat whose registration body was edited', () => {
    const after = swapped(MOTION, 'B.lib.tools.tool(B, 2, 0.4)', 'B.lib.tools.tool(B, 2, 0.6)');
    expect(motionChanges(MOTION, after)).toEqual([{ beat: 'tools.d4c', change: 'changed' }]);
  });

  it('reports an added registration and not its neighbours', () => {
    const reg = "Talk.beat('tools.cr', (B) => B.lib.tools.tool(B, 3, 0.4));    // @153.1\n";
    const after = swapped(MOTION, reg, `${reg}Talk.beat('tools.extra', (B) => B.in('#c5-eye', 0));\n`);
    expect(motionChanges(MOTION, after)).toEqual([{ beat: 'tools.extra', change: 'added' }]);
  });

  it('reports a removed registration', () => {
    const after = swapped(MOTION, "Talk.beat('tools.oh', (B) => B.lib.tools.tool(B, 4, 0.4));    // @158.1\n", '');
    expect(motionChanges(MOTION, after)).toEqual([{ beat: 'tools.oh', change: 'removed' }]);
  });

  it('compares every registration of a repeated beat id, the live last one included', () => {
    const dup = "Talk.beat('c.a', (B) => B.in('#x', 0));\nTalk.beat('c.a', (B) => B.in('#x', 1));\n";
    expect(motionChanges(dup, swapped(dup, "'#x', 1", "'#x', 2"))).toEqual([{ beat: 'c.a', change: 'changed' }]);
    expect(motionChanges(dup, "Talk.beat('c.a', (B) => B.in('#x', 0));\n")).toEqual([{ beat: 'c.a', change: 'changed' }]);
  });
});

describe('spineChanges', () => {
  const edit = (fn: (spine: { chapters: { id: string; beats: Record<string, unknown>[] }[] }) => void): string => {
    const spine = JSON.parse(SPINE);
    fn(spine);
    return JSON.stringify(spine, null, 2);
  };

  it('reports nothing for a reformatted but equal spine', () => {
    expect(spineChanges(SPINE, JSON.stringify(JSON.parse(SPINE)))).toEqual([]);
  });

  it('reports the beats whose notes and builds changed', () => {
    const after = edit((s) => {
      const tools = s.chapters.find((c) => c.id === 'tools')!;
      tools.beats[0]!.notes = 'New notes';
      tools.beats[2]!.builds = [{ sel: '#c5-eye', effect: 'in', t: 0.2, preset: 'rise' }];
    });
    expect(spineChanges(SPINE, after)).toEqual([
      { beat: 'tools.rr', change: 'changed' },
      { beat: 'tools.d4c', change: 'changed' },
    ]);
  });

  it('reports an added and a removed beat', () => {
    const after = edit((s) => {
      const tools = s.chapters.find((c) => c.id === 'tools')!;
      tools.beats = [...tools.beats.filter((b) => b.id !== 'ntr'), { id: 'extra', label: 'Extra' }];
    });
    expect(spineChanges(SPINE, after)).toEqual([
      { beat: 'tools.extra', change: 'added' },
      { beat: 'tools.ntr', change: 'removed' },
    ]);
  });

  it('throws on a spine that is not JSON', () => {
    expect(() => spineChanges(SPINE, '{')).toThrow(/talk\.json/);
  });

  it('throws on a spine that is not an object, and skips a half-edited shape', () => {
    expect(() => spineChanges(SPINE, 'null')).toThrow(/talk\.json after the turn is not a JSON object/);
    expect(spineChanges('{}', '{"chapters":{}}')).toEqual([]);
    expect(spineChanges('{}', '{"chapters":[null,{"id":"c","beats":{}},{"id":"d","beats":[null,{"id":"b"}]}]}')).toEqual([{ beat: 'd.b', change: 'added' }]);
  });

  it('compares every copy of a duplicated beat, and keeps dotted ids apart', () => {
    const dup = (notes: string) => JSON.stringify({ chapters: [{ id: 'c', beats: [{ id: 'a' }, { id: 'a', notes }] }] });
    expect(spineChanges(dup('x'), dup('y'))).toEqual([{ beat: 'c.a', change: 'changed' }]);
    const dotted = (notes: number) => JSON.stringify({ chapters: [{ id: 'a.b', beats: [{ id: 'c' }] }, { id: 'a', beats: [{ id: 'b.c', notes }] }] });
    expect(spineChanges(dotted(1), dotted(2))).toEqual([{ beat: 'a.b.c', change: 'changed' }]);
  });
});

describe('attribute', () => {
  const chapter = {
    id: 'tools',
    beats: [{ id: 'rr' }, { id: 'ntr' }, { id: 'd4c', builds: [{ sel: '.box #c5-tool', effect: 'in', t: 0 }] }],
  };
  const motion = "Talk.beat('tools.rr', (B) => {});\nTalk.beat('tools.ntr', (B) => { B.in('#c5-eye', 0); B.in('#c5-tool', 0); });\n";

  it('maps an element by its build sel first, then a #id mention, then the first beat', () => {
    const changes = [
      { id: 'c5-tool', change: 'changed' as const, made: null },
      { id: 'c5-eye', change: 'changed' as const, made: null },
      { id: 'c5-eyebrow', change: 'added' as const, made: 'claude' },
      { id: null, change: 'changed' as const, made: null },
    ];
    expect(attribute(chapter, motion, changes)).toEqual([
      { id: 'c5-tool', change: 'changed', made: null, beat: 'tools.d4c' },
      { id: 'c5-eye', change: 'changed', made: null, beat: 'tools.ntr' },
      { id: 'c5-eyebrow', change: 'added', made: 'claude', beat: 'tools.rr' },
      { id: null, change: 'changed', made: null, beat: 'tools.rr' },
    ]);
  });

  it('gives no beat to a chapter without beats', () => {
    const changes = [{ id: 'x', change: 'added' as const, made: null }];
    expect(attribute({ id: 'empty', beats: [] }, null, changes)).toEqual([{ id: 'x', change: 'added', made: null, beat: null }]);
  });

  it('maps by a mention inside a registration, skipping preamble text', () => {
    const preamble = "// helper uses #x\nTalk.beat('c.a', (B) => {});\nTalk.beat('c.b', (B) => B.in('#x', 0));\n";
    const changes = [{ id: 'x', change: 'changed' as const, made: null }];
    expect(attribute({ id: 'c', beats: [{ id: 'a' }, { id: 'b' }] }, preamble, changes)[0]!.beat).toBe('c.b');
  });

  it('survives a half-edited chapter shape', () => {
    const changes = [{ id: 'x', change: 'changed' as const, made: null }];
    const bad = (beats: unknown) => attribute({ id: 'c', beats } as never, null, changes)[0]!.beat;
    expect(bad([{ id: 'a', builds: [null, 3] }])).toBe('c.a');
    expect(bad({})).toBeNull();
    expect(bad([{ builds: 'no' }, { id: 'b', builds: {} }])).toBe('c.b');
  });
});
