// groupElements: wraps sibling members in an x-group div, rebases their left and top, and
// the inverse restores the source byte for byte.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { groupElements, ungroupElement } from '../src/edit.ts';
import { sceneElements } from '../src/html.ts';
import { applyPatches, EditError } from '../src/patch.ts';

const DFB = path.join(import.meta.dirname, '../../../fixtures/issta26/scenes/dfb.html');
const file = (text: string) => ({ path: 'scenes/s.html', text });

function groupAndCheck(text: string, opts: Parameters<typeof groupElements>[1]) {
  const e = groupElements(file(text), opts, new Set());
  const out = applyPatches(text, e.patches);
  expect(applyPatches(out, e.inverse)).toBe(text);
  const els = sceneElements(out);
  const at = (id: string) => els.findIndex((x) => x.id === id);
  return { out, els, at, wrapper: els[at(opts.id)]! };
}

describe('groupElements', () => {
  it('groups #need1 and #need2 in dfb.html and round trips', () => {
    const text = fs.readFileSync(DFB, 'utf8');
    const { els, at, wrapper } = groupAndCheck(text, {
      ids: ['need2', 'need1'], id: 'needs', box: { left: 420, top: 300, width: 920, height: 260 },
      children: { need1: { left: 0, top: 0 }, need2: { left: 760, top: 0 } },
    });
    expect(wrapper.attrs.get('class')).toBe('x-group');
    expect(wrapper.attrs.get('data-made')).toBe('app');
    expect(wrapper.attrs.get('style')).toBe('position:absolute;left:420px;top:300px;width:920px;height:260px');
    expect(wrapper.parent).toBe(at('c4'));
    const kids = els.filter((x) => x.parent === at('needs')).map((x) => x.id);
    expect(kids).toEqual(['need1', 'need2']);
    expect(els[at('need1')]!.attrs.get('style')).toBe('left:0px;top:0px');
    expect(els[at('need2')]!.attrs.get('style')).toBe('left:760px;top:0px');
    expect(els[at('need1')]!.attrs.has('data-a')).toBe(true);
  });

  it('leaves a node between members below the wrapper', () => {
    const text = '<div id="s">\n  <p id="a" style="left:10px;top:10px">a</p>\n  <p id="mid">m</p>\n  <p id="b" style="left:50px;top:10px">b</p>\n</div>\n';
    const { els, at } = groupAndCheck(text, {
      ids: ['a', 'b'], id: 'g', box: { left: 10, top: 10, width: 60, height: 20 },
      children: { a: { left: 0, top: 0 }, b: { left: 40, top: 0 } },
    });
    const top = els.filter((x) => x.parent === at('s')).map((x) => x.id);
    expect(top).toEqual(['mid', 'g']);
    expect(els[at('mid')]!.parent).toBe(at('s'));
  });

  it('adds a style attribute to a member that has none', () => {
    const text = '<div id="s"><p id="a">a</p><p id="b" style="top:4px;color:red">b</p></div>';
    const { els, at } = groupAndCheck(text, {
      ids: ['a', 'b'], id: 'g', box: { left: 0, top: 0, width: 10, height: 10 },
      children: { a: { left: 1, top: 2 }, b: { left: 3, top: 0.5 } },
    });
    expect(els[at('a')]!.attrs.get('style')).toBe('left:1px;top:2px');
    expect(els[at('b')]!.attrs.get('style')).toBe('top:0.5px;color:red;left:3px');
    expect(els[at('a')]!.parent).toBe(at('g'));
  });

  it('writes data-made="claude" when made is claude', () => {
    const text = '<div id="s"><p id="a">a</p><p id="b">b</p></div>';
    const { wrapper } = groupAndCheck(text, {
      ids: ['a', 'b'], id: 'g', box: { left: 0, top: 0, width: 10, height: 10 },
      children: { a: { left: 0, top: 0 }, b: { left: 0, top: 5 } }, made: 'claude',
    });
    expect(wrapper.attrs.get('data-made')).toBe('claude');
  });

  const groupElementsRefusal = (text: string, opts: Parameters<typeof groupElements>[1], taken: ReadonlySet<string>) => {
    try { groupElements(file(text), opts, taken); } catch (e) { return e instanceof EditError ? e.code : String(e); }
    return 'accepted';
  };
  const refusal = (text: string, opts: Parameters<typeof groupElements>[1]) => groupElementsRefusal(text, opts, new Set());
  const two = { left: 0, top: 0 };

  it('refuses a parent whose content model would reparse the wrapper elsewhere', () => {
    const p = '<div id="root"><p id="s"><span id="a">a</span> <span id="b">b</span></p></div>';
    expect(refusal(p, { ids: ['a', 'b'], id: 'g', box: { ...two, width: 1, height: 1 }, children: { a: two, b: two } })).toBe('bad-parent');
    const table = '<table id="s"><tr id="a"><td>a</td></tr><tr id="b"><td>b</td></tr></table>';
    expect(refusal(table, { ids: ['a', 'b'], id: 'g', box: { ...two, width: 1, height: 1 }, children: { a: two, b: two } })).toBe('bad-parent');
  });

  it('refuses a member id that is only an inherited key of children', () => {
    const text = '<div id="s"><p id="constructor" style="left:5px">a</p><p id="b">b</p></div>';
    expect(refusal(text, { ids: ['constructor', 'b'], id: 'g', box: { ...two, width: 1, height: 1 }, children: { b: two } })).toBe('bad-children');
  });

  it('refuses a repeated member id', () => {
    const text = '<div id="s"><p id="a">a</p><p id="b">b</p></div>';
    expect(refusal(text, { ids: ['a', 'a', 'b'], id: 'g', box: { ...two, width: 1, height: 1 }, children: { a: two, b: two } })).toBe('duplicate-member');
  });

  const box = { ...two, width: 1, height: 1 };
  const ab = '<div id="s"><p id="a">a</p><p id="b">b</p></div>';
  const pair = { ids: ['a', 'b'], id: 'g', box, children: { a: two, b: two } };

  it('refuses members that are not siblings', () => {
    const text = '<div id="s"><p id="a">a</p><div id="t"><p id="b">b</p></div></div>';
    expect(refusal(text, pair)).toBe('not-siblings');
  });

  it('refuses a member nested in another member', () => {
    const text = '<div id="s"><div id="a"><p id="b">b</p></div></div>';
    expect(refusal(text, pair)).toBe('nested-member');
  });

  it('refuses members inside an svg', () => {
    const text = '<div id="s"><svg id="v"><rect id="a"/><rect id="b"/></svg></div>';
    expect(refusal(text, pair)).toBe('in-svg');
  });

  it('refuses a taken wrapper id, in the scene or in taken', () => {
    expect(refusal(ab, { ...pair, id: 's' })).toBe('id-taken');
    expect(groupElementsRefusal(ab, pair, new Set(['g']))).toBe('id-taken');
  });

  it('refuses a malformed wrapper id', () => {
    expect(refusal(ab, { ...pair, id: 'a"b' })).toBe('bad-id');
    expect(refusal(ab, { ...pair, id: '' })).toBe('bad-id');
  });

  it('refuses a children map with a key that is not a member', () => {
    expect(refusal(ab, { ...pair, children: { a: two, b: two, c: two } })).toBe('bad-children');
    expect(refusal(ab, { ...pair, children: { a: two, b: { left: NaN, top: 0 } } })).toBe('bad-children');
  });

  it('refuses a non-finite box', () => {
    expect(refusal(ab, { ...pair, box: { ...box, width: Infinity } })).toBe('bad-box');
    expect(refusal(ab, { ...pair, box: { ...box, left: NaN } })).toBe('bad-box');
    expect(refusal(ab, { ...pair, box: { ...box, width: -1 } })).toBe('bad-box');
    expect(refusal(ab, { ...pair, box: { ...box, height: -1 } })).toBe('bad-box');
  });

  it('refuses a children map or ids list of the wrong type', () => {
    const bad = (o: object) => o as Parameters<typeof groupElements>[1];
    expect(refusal(ab, bad({ ...pair, children: null }))).toBe('bad-children');
    expect(refusal(ab, bad({ ...pair, children: ['a'] }))).toBe('bad-children');
    expect(refusal(ab, bad({ ...pair, ids: 'ab' }))).toBe('bad-ids');
  });

  it('refuses a made that is not app or claude', () => {
    expect(refusal(ab, { ...pair, made: 'x" onclick="alert(1)' as 'app' })).toBe('bad-made');
    expect(refusal(ab, { ...pair, made: 'claude' })).toBe('accepted');
  });

  it('keeps CRLF line endings', () => {
    const text = '<div id="s">\r\n  <p id="a">a</p>\r\n  <p id="b">b</p>\r\n</div>\r\n';
    const { out } = groupAndCheck(text, { ids: ['a', 'b'], id: 'g', box: { ...two, width: 1, height: 1 }, children: { a: two, b: two } });
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
  });
});

describe('ungroupElement', () => {
  const ungroup = (text: string, opts: Parameters<typeof ungroupElement>[1]) => {
    const e = ungroupElement(file(text), opts);
    const out = applyPatches(text, e.patches);
    expect(applyPatches(out, e.inverse)).toBe(text);
    return out;
  };
  const refusal = (text: string, opts: Parameters<typeof ungroupElement>[1]) => {
    try { ungroupElement(file(text), opts); } catch (e) { return e instanceof EditError ? e.code : String(e); }
    return 'accepted';
  };
  const wrap = (style: string, inner: string) => `<div id="s">\n  <div id="g" class="x-group" style="${style}">${inner}</div>\n</div>`;
  const ab = '\n    <p id="a" style="left:0px;top:0px">a</p>\n    <p id="b" style="left:9px;top:0px">b</p>\n  ';
  const pos = { a: { left: 1, top: 2 }, b: { left: 10, top: 2 } };

  it('undoes a group of #need1 and #need2 in dfb.html byte for byte', () => {
    const text = fs.readFileSync(DFB, 'utf8');
    const g = groupElements(file(text), {
      ids: ['need1', 'need2'], id: 'needs', box: { left: 420, top: 300, width: 920, height: 260 },
      children: { need1: { left: 0, top: 0 }, need2: { left: 760, top: 0 } },
    }, new Set());
    const grouped = applyPatches(text, g.patches);
    const out = ungroup(grouped, { id: 'needs', children: { need1: { left: 420, top: 300 }, need2: { left: 1180, top: 300 } } });
    expect(out).toBe(text);
  });

  it('accepts #stations and moves its children into its parent', () => {
    const text = fs.readFileSync(DFB, 'utf8');
    const kids = ['src1', 'src2', 'src3', 'strack', 'bugcard', 'stn1', 'stn2', 'stn3', 'stn4', 'stn5'];
    const children = Object.fromEntries(kids.map((id, i) => [id, { left: 120 + i, top: 250 }]));
    const out = ungroup(text, { id: 'stations', children });
    const els = sceneElements(out);
    const at = (id: string) => els.findIndex((x) => x.id === id);
    expect(at('stations')).toBe(-1);
    expect(kids.every((id) => els[at(id)]!.parent === els[at('fifty')]!.parent)).toBe(true);
    expect(out).toContain('\n    <div class="src" id="src1" data-a style="left:120px;top:250px">');
    expect(els[at('src2')]!.attrs.get('style')).toBe('left:121px;top:250px');
    expect(els[at('strack')]!.attrs.get('style')).toBe('left:123px;top:250px');
  });

  it('keeps inline children inline', () => {
    const text = '<div id="s"><div id="g" style="left:5px"><i id="a">a</i> <i id="b">b</i></div></div>';
    expect(ungroup(text, { id: 'g', children: { a: { left: 5, top: 0 }, b: { left: 6, top: 0 } } }))
      .toBe('<div id="s"><i id="a" style="left:5px;top:0px">a</i> <i id="b" style="left:6px;top:0px">b</i></div>');
  });

  it('refuses text in the wrapper', () => {
    expect(refusal(wrap('left:1px', `${ab}tail`), { id: 'g', children: pos })).toBe('group-text');
    expect(refusal(wrap('left:1px', `<!-- c -->${ab}`), { id: 'g', children: pos })).toBe('group-text');
  });

  it('refuses a child without an id', () => {
    expect(refusal(wrap('left:1px', `${ab}<p>c</p>`), { id: 'g', children: pos })).toBe('child-no-id');
  });

  it('refuses extra style keys on the wrapper', () => {
    expect(refusal(wrap('left:1px;opacity:.5', ab), { id: 'g', children: pos })).toBe('group-styled');
    expect(refusal(wrap('left:1px;rotate:10deg', ab), { id: 'g', children: pos })).toBe('group-rotated');
    expect(refusal(wrap('transform:rotate(3deg)', ab), { id: 'g', children: pos })).toBe('group-rotated');
  });

  it('refuses wrapper styles that hide a declaration in a comment or an escape', () => {
    expect(refusal(wrap('left:1px/*(*/;opacity:.5', ab), { id: 'g', children: pos })).toBe('group-styled');
    expect(refusal(wrap("left:1px/*'*/;rotate:10deg;/*'*/", ab), { id: 'g', children: pos })).toBe('group-rotated');
    expect(refusal(wrap('left:1px\\(;transform:rotate(3deg)', ab), { id: 'g', children: pos })).toBe('group-rotated');
    expect(refusal(wrap('left:calc(1px)', ab), { id: 'g', children: pos })).toBe('group-styled');
    expect(refusal(wrap('ROTATE:10deg', ab), { id: 'g', children: pos })).toBe('group-rotated');
  });

  it('refuses an ungroup that the parser would move under another parent', () => {
    const text = '<div id="s"><p id="x">x<div id="g"><span id="a">a</span></div></p></div>';
    expect(refusal(text, { id: 'g', children: { a: { left: 1, top: 2 } } })).toBe('bad-parent');
  });

  it('keeps blank lines and each gap\'s own line endings', () => {
    const text = '<div id="s">\n  <div id="g">\n    <p id="a">a</p>\n\n    <p id="b">b</p>\r\n    <p id="c">c</p>\n  </div>\n</div>';
    const out = ungroup(text, { id: 'g', children: { ...pos, c: pos.a } });
    expect(out).toContain('top:2px">a</p>\n\n  <p id="b"');
    expect(out).toContain('top:2px">b</p>\r\n  <p id="c"');
  });

  it('refuses a children map that does not match the children', () => {
    expect(refusal(wrap('left:1px', ab), { id: 'g', children: { a: pos.a } })).toBe('bad-children');
    expect(refusal(wrap('left:1px', ab), { id: 'g', children: { ...pos, c: pos.a } })).toBe('bad-children');
    expect(refusal(wrap('left:1px', ab), { id: 'g', children: { a: pos.a, b: { left: 1 } as never } })).toBe('bad-children');
  });

  it('refuses a wrapper that is not a div', () => {
    const svg = '<div id="s"><svg id="g" width="10"><rect id="a" x="1"/></svg></div>';
    expect(refusal(svg, { id: 'g', children: { a: pos.a } })).toBe('bad-parent');
    const tbody = '<table id="s"><tbody id="g"><tr id="a"><td>x</td></tr></tbody></table>';
    expect(refusal(tbody, { id: 'g', children: { a: pos.a } })).toBe('bad-parent');
  });

  it('refuses a missing wrapper and an empty one', () => {
    expect(refusal(wrap('left:1px', ab), { id: 'nope', children: pos })).toBe('no-element');
    expect(refusal(wrap('left:1px', ' '), { id: 'g', children: {} })).toBe('no-members');
  });
});
