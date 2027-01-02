// talk.compose insert, id (A7.5), connect (C5.9a), delete and duplicate (A7.6b) intents: the ops they build against issta26, applied through talk.edit.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadTalk, readArrow, sceneElements, validateTalk, type LoadedTalk } from '@sage/core';
import { compose } from '../src/build/compose.ts';
import { applyEdit, applyInverse } from '../src/edit.ts';
import { buildParamCheckers, buildResultCheckers, paramCheckers, type EditParams, type LeafEditParams } from '../src/protocol.ts';
import { RPC_FIXTURES, tempTalk } from './helpers.ts';

let t: ReturnType<typeof tempTalk>;
let talk: LoadedTalk;
beforeEach(() => { t = tempTalk(); talk = loadTalk(t.root); });
afterEach(() => t.cleanup());

const zero = () => 0;
const opsOf = (r: ReturnType<typeof compose>) => r.op!.args.ops;
const read = (f: string) => fs.readFileSync(path.join(t.root, f), 'utf8');

describe('compose insert', () => {
  it('at tools.d4c: an insert into #c5, a fade in at d4c and a fade-out at the first beat of results, and it validates clean', () => {
    const r = compose(talk, { intent: 'insert', kind: 'text', beat: 'tools.d4c', text: 'Hello' }, { rand: zero });
    expect(r.ids).toEqual(['c5-x-text-0000']);
    const [ins, enter, exit, ...rest] = opsOf(r);
    expect(rest).toEqual([]);
    expect(ins).toEqual({ op: 'insertElement', args: { kind: 'text', root: 'c5', id: 'c5-x-text-0000', box: { x: 720, y: 480, w: 480, h: 120 }, text: 'Hello', made: 'app' } });
    expect(enter).toMatchObject({ op: 'setBuilds', args: { ref: 'tools.d4c' } });
    expect((enter!.args as { builds: unknown[] }).builds.at(-1)).toMatchObject({ sel: '#c5-x-text-0000', preset: 'fade', t: 0 });
    expect(exit).toMatchObject({ op: 'setBuilds', args: { ref: 'results.rq1' } });
    expect((exit!.args as { builds: unknown[] }).builds.at(-1)).toMatchObject({ sel: '#c5-x-text-0000', preset: 'fade-out' });
    const before = validateTalk(talk).filter((d) => d.severity === 'error');
    expect(paramCheckers['talk.edit'](r.op)).toEqual([]);
    expect(buildResultCheckers['talk.compose'](r)).toEqual([]);
    const files = ['talk.json', 'scenes/tools.html'], original = files.map(read);
    const applied = applyEdit(t.root, null, r.op as EditParams);
    const next = loadTalk(t.root);
    expect(next.chapters.find((c) => c.id === 'tools')!.scene!.text).toContain('id="c5-x-text-0000"');
    expect(validateTalk(next).filter((d) => d.severity === 'error')).toEqual(before);
    applyInverse(t.root, null, applied.inverse);
    expect(files.map(read)).toEqual(original);
  });

  it('takes an explicit box and root', () => {
    const box = { x: 10, y: 20, w: 300, h: 100 };
    const r = compose(talk, { intent: 'insert', kind: 'box', beat: 'dfb.needs', root: 'c4', box }, { rand: zero });
    expect(opsOf(r)[0]!.args).toMatchObject({ kind: 'box', root: 'c4', id: 'c4-x-box-0000', box });
    expect(opsOf(r)[2]).toMatchObject({ op: 'setBuilds', args: { ref: 'tools.rr' } });
    // dfb.html has two .scene roots, so the root must be named there
    expect(() => compose(talk, { intent: 'insert', kind: 'box', beat: 'dfb.needs' })).toThrow(/root/);
    // a root outside the beat's scene would split the element from its lifetime
    expect(() => compose(talk, { intent: 'insert', kind: 'box', beat: 'tools.d4c', root: 'c4' })).toThrow(expect.objectContaining({ code: 'no-root' }));
  });

  it('an arrow takes its points, or a default one centred at `at`', () => {
    const from = { x: 100, y: 100 }, to = { x: 400, y: 200 };
    const r = compose(talk, { intent: 'insert', kind: 'arrow', beat: 'tools.d4c', from, to, head: 'both' }, { rand: zero });
    expect(opsOf(r)[0]!.args).toEqual({ kind: 'arrow', root: 'c5', id: 'c5-x-arrow-0000', arrow: { from, to, head: 'both' }, made: 'app' });
    expect(opsOf(r).map((o) => o.op)).toEqual(['insertElement', 'setBuilds', 'setBuilds']);
    const d = compose(talk, { intent: 'insert', kind: 'arrow', beat: 'tools.d4c', at: { x: 500, y: 300 } }, { rand: zero });
    expect((opsOf(d)[0]!.args as { arrow: unknown }).arrow).toEqual({ from: { x: 340, y: 300 }, to: { x: 660, y: 300 } });
  });

  it('an image fits its natural size', () => {
    const r = compose(talk, { intent: 'insert', kind: 'image', beat: 'tools.d4c', src: 'assets/x.png', alt: 'X', natural: { w: 3840, h: 1080 } }, { rand: zero });
    expect(opsOf(r)[0]!.args).toMatchObject({ box: { x: 480, y: 405, w: 960, h: 270 }, src: 'assets/x.png', alt: 'X' });
  });

  it("made 'claude' in process writes data-made=\"claude\"; over RPC it is rejected", () => {
    const r = compose(talk, { intent: 'insert', kind: 'box', beat: 'tools.d4c' }, { made: 'claude', rand: zero });
    const ins = opsOf(r)[0] as EditParams;
    applyEdit(t.root, null, ins);
    expect(loadTalk(t.root).chapters.find((c) => c.id === 'tools')!.scene!.text).toMatch(/id="c5-x-box-0000"[^>]*data-made="claude"|data-made="claude"[^>]*id="c5-x-box-0000"/);
    const check = buildParamCheckers['talk.compose'];
    expect(check({ intent: 'insert', kind: 'box', beat: 'tools.d4c', made: 'app' })).toEqual([]);
    expect(check({ intent: 'insert', kind: 'box', beat: 'tools.d4c', made: 'claude' })).toEqual(["params.made: expected 'app' (only in-process callers pass 'claude')"]);
    expect(check({ intent: 'insert', kind: 'box', beat: 'tools.d4c', from: { x: 0, y: 0 }, to: { x: 1, y: 1 } })).toEqual(['params: only an arrow takes from, to and head']);
    expect(check({ intent: 'nope' })).toEqual(['params.intent: expected insert, id, delete, duplicate, connect or arrowToConnector']);
  });

  it('refuses an image intent talk.edit would refuse', () => {
    const check = buildParamCheckers['talk.compose'];
    expect(check({ intent: 'insert', kind: 'image', beat: 'tools.d4c' })).toEqual(['params: an image needs a src']);
    expect(check({ intent: 'insert', kind: 'box', beat: 'tools.d4c', src: 'assets/x.png', text: 'x' })).toEqual(['params: only an image takes src and alt', 'params: only a text takes text']);
    expect(() => compose(talk, { intent: 'insert', kind: 'image', beat: 'tools.d4c', src: 'javascript:x' })).toThrow(expect.objectContaining({ code: 'unsafe-attr' }));
  });

  it('refuses a chapter with no scene', () => {
    expect(() => compose(talk, { intent: 'insert', kind: 'text', beat: 'backup.agent' })).toThrow(expect.objectContaining({ code: 'no-scene' }));
  });
});

describe('compose id', () => {
  it("avoids every scene's ids", () => {
    applyEdit(t.root, null, { op: 'insertElement', args: { kind: 'box', root: 'c4', id: 'c5-x-box-0000', box: { x: 0, y: 0, w: 10, h: 10 } } });
    const r = compose(loadTalk(t.root), { intent: 'id', root: 'c5', kind: 'box' }, { rand: zero });
    expect(r).toEqual({ ids: ['c5-x-box-0001'] });
  });

  it('names a group wrapper, a kind only the id intent takes', () => {
    expect(buildParamCheckers['talk.compose']({ intent: 'id', root: 'c5', kind: 'group' })).toEqual([]);
    expect(compose(talk, { intent: 'id', root: 'c5', kind: 'group' }, { rand: zero })).toEqual({ ids: ['c5-x-group-0000'] });
    expect(buildParamCheckers['talk.compose']({ intent: 'insert', beat: 'tools.rr', kind: 'group' })).toHaveLength(1);
  });

  it('refuses a root too long for the id to fit the wire', () => {
    const root = 'a'.repeat(128);
    expect(buildParamCheckers['talk.compose']({ intent: 'id', root, kind: 'ellipse' })).toEqual([]);
    expect(() => compose(talk, { intent: 'id', root, kind: 'ellipse' })).toThrow(expect.objectContaining({ code: 'bad-id' }));
  });
});

describe('compose connect', () => {
  const LAYER_STYLE = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5';
  const bare = { intent: 'connect', beat: 'dfb.needs', root: 'c4', d: 'M 100 100 L 400 100', heads: ['to'] } as const;
  const eyeToChip = { ...bare, from: 'c4-eye', to: 'bugchip', anchors: { from: 'auto', to: 'auto' } };
  const dfb = () => read('scenes/dfb.html');

  it('the first connector creates the <root>-x-wires layer, then the path, its head and the lifetime, all keyed by id', () => {
    const r = compose(talk, eyeToChip, { rand: zero });
    expect(r.ids).toEqual(['c4-x-wire-0000', 'c4-x-wire-0000-head-to']);
    const [layer, wire, head, ...lifetime] = opsOf(r);
    expect(layer).toEqual({ op: 'insertSvgElement', args: { parent: 'c4', tag: 'svg', attrs: { id: 'c4-x-wires', class: 'x-wires', style: LAYER_STYLE }, index: 0 } });
    expect(wire).toEqual({ op: 'insertSvgElement', args: { parent: 'c4-x-wires', tag: 'path', attrs: {
      id: 'c4-x-wire-0000', d: 'M 100 100 L 400 100', fill: 'none', stroke: 'var(--ink)', 'stroke-width': 2,
      'data-from': 'c4-eye', 'data-to': 'bugchip', 'data-from-anchor': 'auto', 'data-to-anchor': 'auto', 'data-route': 'straight', 'data-made': 'app',
    } } });
    expect(head).toEqual({ op: 'insertSvgElement', args: { parent: 'c4-x-wires', tag: 'path', attrs: {
      id: 'c4-x-wire-0000-head-to', d: 'M400 100 L388 106 L388 94 Z', fill: 'var(--ink)', 'data-head-of': 'c4-x-wire-0000', 'data-head': 'to', 'data-made': 'app',
    } } });
    expect(lifetime.map((o) => o.op)).toEqual(['setBuilds', 'setBuilds']);
    expect(JSON.stringify(opsOf(r))).not.toContain('>');
    expect(paramCheckers['talk.edit'](r.op)).toEqual([]);
    expect(buildResultCheckers['talk.compose'](r)).toEqual([]);
    const before = validateTalk(talk).filter((d) => d.severity === 'error');
    const files = ['talk.json', 'scenes/dfb.html'], original = files.map(read);
    const applied = applyEdit(t.root, null, r.op as EditParams);
    expect(dfb()).toMatch(/<svg id="c4-x-wires" class="x-wires" style="[^"]+">\s*<path id="c4-x-wire-0000" d="M 100 100 L 400 100"[^>]*\/>\s*<path id="c4-x-wire-0000-head-to"/);
    expect(validateTalk(loadTalk(t.root)).filter((d) => d.severity === 'error')).toEqual(before);
    applyInverse(t.root, null, applied.inverse);
    expect(files.map(read)).toEqual(original);
  });

  it('the second connector reuses the layer and takes fresh ids for its path and heads', () => {
    applyEdit(t.root, null, compose(talk, eyeToChip, { rand: zero }).op as EditParams);
    const r = compose(loadTalk(t.root), { ...bare, to: 'bugchip', anchors: { to: '0.5, 1' }, heads: ['from', 'to'], route: 'elbow' }, { rand: zero });
    expect(r.ids).toEqual(['c4-x-wire-0001', 'c4-x-wire-0001-head-from', 'c4-x-wire-0001-head-to']);
    const ops = opsOf(r);
    expect(ops.map((o) => o.op)).toEqual(['insertSvgElement', 'insertSvgElement', 'insertSvgElement', 'setBuilds', 'setBuilds']);
    expect(ops[0]!.args).toMatchObject({ parent: 'c4-x-wires', attrs: { id: 'c4-x-wire-0001', 'data-to': 'bugchip', 'data-to-anchor': '0.5,1', 'data-route': 'elbow' } });
    expect(ops[0]!.args).not.toHaveProperty('attrs.data-from');
    expect(ops[1]!.args).toMatchObject({ attrs: { id: 'c4-x-wire-0001-head-from', d: 'M100 100 L112 94 L112 106 Z', 'data-head': 'from' } });
    applyEdit(t.root, null, r.op as EditParams);
    expect(dfb().match(/id="c4-x-wires"/g)).toHaveLength(1);
  });

  it('the lifetime steps fade the path and its heads in at the beat and out at the next chapter', () => {
    const [, , , enter, exit] = opsOf(compose(talk, eyeToChip, { rand: zero }));
    expect(enter).toMatchObject({ op: 'setBuilds', args: { ref: 'dfb.needs' } });
    expect((enter!.args as { builds: unknown[] }).builds.at(-1)).toMatchObject({ sel: '#c4-x-wire-0000, #c4-x-wire-0000-head-to', preset: 'fade' });
    expect(exit).toMatchObject({ op: 'setBuilds', args: { ref: 'tools.rr' } });
    expect((exit!.args as { builds: unknown[] }).builds.at(-1)).toMatchObject({ sel: '#c4-x-wire-0000, #c4-x-wire-0000-head-to', preset: 'fade-out' });
  });

  it("made 'claude' writes data-made=\"claude\" on the path and its heads", () => {
    const r = compose(talk, eyeToChip, { made: 'claude', rand: zero });
    applyEdit(t.root, null, r.op as EditParams);
    expect(dfb().match(/data-made="claude"/g)).toHaveLength(2);
  });

  it('refuses both ends free, a d outside the path grammar and a missing target', () => {
    const free = { ...bare, anchors: {} };
    expect(() => compose(talk, free)).toThrow(expect.objectContaining({ code: 'bad-intent' }));
    expect(() => compose(talk, { ...eyeToChip, d: 'M 100 100 L 400' })).toThrow(expect.objectContaining({ code: 'bad-value' }));
    expect(() => compose(talk, { ...eyeToChip, to: 'nope' })).toThrow(expect.objectContaining({ code: 'no-target' }));
  });

  it('refuses heads and anchors outside their grammar and a malformed intent as bad-intent', () => {
    const bad = expect.objectContaining({ code: 'bad-intent' });
    for (const heads of [['__proto__'], ['to', 'to'], undefined]) expect(() => compose(talk, { ...eyeToChip, heads } as never)).toThrow(bad);
    for (const anchors of [{ to: 'bogus' }, { to: '2,2' }, { to: 5 }, undefined]) expect(() => compose(talk, { ...eyeToChip, anchors } as never)).toThrow(bad);
    for (const route of ['bogus', 'constructor', 5]) expect(() => compose(talk, { ...eyeToChip, route } as never)).toThrow(bad);
  });

  it('refuses a self loop and targets that are the root, the layer, a wire or a head', () => {
    const bad = expect.objectContaining({ code: 'bad-intent' });
    expect(() => compose(talk, { ...eyeToChip, to: 'c4-eye' })).toThrow(bad);
    applyEdit(t.root, null, compose(talk, eyeToChip, { rand: zero }).op as EditParams);
    for (const to of ['c4', 'c4-x-wires', 'c4-x-wire-0000', 'c4-x-wire-0000-head-to']) expect(() => compose(loadTalk(t.root), { ...eyeToChip, to })).toThrow(bad);
  });

  it('a head takes its direction from the first point that differs from the tip', () => {
    const headOf = (d: string, end: 'from' | 'to') => opsOf(compose(talk, { ...eyeToChip, d, heads: [end] }, { rand: zero }))[2]!.args;
    expect(headOf('M 0 0 C 0 0 50 50 100 100', 'from')).toMatchObject({ attrs: { d: 'M0 0 L12.73 4.24 L4.24 12.73 Z' } });
    expect(headOf('M 100 100 C 200 0 400 100 400 100', 'to')).toMatchObject({ attrs: { 'data-head': 'to' } });
    expect(headOf('M 0 0 L 100 0 L 100 0', 'to')).toMatchObject({ attrs: { d: 'M100 0 L88 6 L88 -6 Z' } });
    expect(() => headOf('M 5 5 L 5 5', 'to')).toThrow(expect.objectContaining({ code: 'bad-intent' }));
  });

  it('the wire fixtures are what compose returns for the request', () => {
    const fixture = (f: string) => JSON.parse(fs.readFileSync(path.join(RPC_FIXTURES, 'build', f), 'utf8'));
    const request = fixture('talk.compose.request.connect.json'), response = fixture('talk.compose.response.connect.json');
    expect(compose(talk, request.params, { rand: () => 0x3a7f / 0x10000 })).toEqual(response.result);
  });
});

describe('compose arrowToConnector', () => {
  const place = () => {
    const r = compose(talk, { intent: 'insert', kind: 'arrow', beat: 'dfb.needs', root: 'c4', from: { x: 100, y: 100 }, to: { x: 400, y: 100 } }, { rand: zero });
    applyEdit(t.root, null, r.op as EditParams);
    return loadTalk(t.root);
  };
  const id = 'c4-x-arrow-0000';
  const toChip = { intent: 'arrowToConnector', id, to: 'bugchip', anchors: { to: 'auto' }, d: 'M 100 100 L 400 100', heads: ['to'] } as const;
  const builds = (f: string) => JSON.stringify(JSON.parse(f).chapters);

  it('deletes the arrow and inserts the layer, a path keeping its id, stroke and width, and its head; its steps take the head', () => {
    const next = place();
    const r = compose(next, toChip);
    expect(r.ids).toEqual([id, `${id}-head-to`]);
    const [del, layer, wire, head, ...steps] = opsOf(r);
    expect(steps.map((o) => o.op)).toEqual(['setBuilds', 'setBuilds']);
    expect(del).toEqual({ op: 'deleteElement', args: { id } });
    expect(layer).toMatchObject({ op: 'insertSvgElement', args: { parent: 'c4', attrs: { id: 'c4-x-wires', class: 'x-wires' }, index: 0 } });
    expect(wire).toEqual({ op: 'insertSvgElement', args: { parent: 'c4-x-wires', tag: 'path', attrs: {
      id, d: 'M 100 100 L 400 100', fill: 'none', stroke: 'var(--ink)', 'stroke-width': 2, 'data-to': 'bugchip', 'data-to-anchor': 'auto', 'data-route': 'straight', 'data-made': 'app',
    } } });
    expect(head).toMatchObject({ args: { attrs: { id: `${id}-head-to`, fill: 'var(--ink)', 'data-head-of': id } } });
    expect(paramCheckers['talk.edit'](r.op)).toEqual([]);
    expect(buildResultCheckers['talk.compose'](r)).toEqual([]);
    const spine = read('talk.json');
    expect(spine).toContain(`"#${id}"`);
    applyEdit(t.root, null, r.op as EditParams);
    expect(builds(read('talk.json'))).toEqual(builds(spine).replaceAll(`"#${id}"`, `"#${id}, #${id}-head-to"`));
    expect(read('scenes/dfb.html')).toMatch(new RegExp(`<path id="${id}" d="M 100 100 L 400 100"`));
    expect(read('scenes/dfb.html')).not.toContain('class="x-arrow"');
  });

  it('reuses the wire layer when the scene has one', () => {
    applyEdit(t.root, null, compose(talk, { intent: 'connect', beat: 'dfb.needs', root: 'c4', from: 'c4-eye', to: 'bugchip', anchors: {}, d: 'M 0 0 L 9 9', heads: [] }, { rand: zero }).op as EditParams);
    const ops = opsOf(compose(place(), toChip));
    expect(ops.map((o) => o.op)).toEqual(['deleteElement', 'insertSvgElement', 'insertSvgElement', 'setBuilds', 'setBuilds']);
    expect(ops[1]!.args).toMatchObject({ parent: 'c4-x-wires', attrs: { id } });
  });

  it('refuses a box and a hand-edited arrow', () => {
    const next = place(), bad = expect.objectContaining({ code: 'bad-intent' });
    expect(() => compose(next, { ...toChip, id: 'c4-eye', to: 'bugchip' })).toThrow(bad);
    const f = path.join(t.root, 'scenes/dfb.html');
    fs.writeFileSync(f, read('scenes/dfb.html').replace(/(class="shaft"[^>]*stroke-width=")2"/, '$13"'));
    expect(read('scenes/dfb.html')).toMatch(/class="shaft"[^>]*stroke-width="3"/);
    expect(() => compose(loadTalk(t.root), toChip)).toThrow(bad);
  });

  it('carries a recolored arrow\'s last color declaration, and refuses one a stroke cannot hold', () => {
    const recolor = (style: string) => {
      const f = path.join(t.root, 'scenes/dfb.html'), html = read('scenes/dfb.html');
      fs.writeFileSync(f, html.replace(new RegExp(`(id="${id}"[^>]*style=")([^"]*)"`), `$1$2;${style}"`));
      return loadTalk(t.root);
    };
    const strokeOf = (next: LoadedTalk) => (opsOf(compose(next, toChip))[2]!.args as unknown as { attrs: { stroke: string } }).attrs.stroke;
    place();
    expect(strokeOf(recolor('color:var(--ink);COLOR:#f00'))).toBe('#f00');
    expect(strokeOf(recolor("font-family:'x;color:#fff'"))).toBe('#f00');
    expect(() => compose(recolor('color:red'), toChip)).toThrow(expect.objectContaining({ code: 'bad-intent', message: expect.stringContaining('"red"') }));
  });

  it('the batch reverts byte-identically, and the wire fixtures are what compose returns', () => {
    const next = place(), files = ['talk.json', 'scenes/dfb.html'], original = files.map(read);
    const fixture = (f: string) => JSON.parse(fs.readFileSync(path.join(RPC_FIXTURES, 'build', f), 'utf8'));
    const request = fixture('talk.compose.request.arrowToConnector.json'), response = fixture('talk.compose.response.arrowToConnector.json');
    const r = compose(next, request.params);
    expect(r).toEqual(response.result);
    const applied = applyEdit(t.root, null, r.op as EditParams);
    applyInverse(t.root, null, applied.inverse);
    expect(files.map(read)).toEqual(original);
  });
});

describe('compose delete', () => {
  const tools = () => read('scenes/tools.html');
  const eyeStep = { sel: '#c5-eye', preset: 'fade', t: 0 };

  it('deleting #c5-eye removes its steps, reports its JS refs and reverts identically', () => {
    applyEdit(t.root, null, { op: 'setBuilds', args: { ref: 'tools.d4c', builds: [eyeStep] } });
    const r = compose(loadTalk(t.root), { intent: 'delete', ids: ['c5-eye'] });
    expect(r.op).toEqual({ op: 'batch', args: { title: 'Delete', ops: [
      { op: 'deleteElement', args: { id: 'c5-eye' } }, { op: 'setBuilds', args: { ref: 'tools.d4c', builds: null } },
    ] } });
    expect(r.jsRefs.map((j) => [j.beat, j.file, j.method])).toEqual([['tools.rr', 'beats/tools.js', 'in'], ['results.rq1', 'beats/results.js', 'out']]);
    expect(buildResultCheckers['talk.compose'](r)).toEqual([]);
    const files = ['talk.json', 'scenes/tools.html'], original = files.map(read);
    const applied = applyEdit(t.root, null, r.op as EditParams);
    expect(tools()).not.toContain('id="c5-eye"');
    applyInverse(t.root, null, applied.inverse);
    expect(files.map(read)).toEqual(original);
  });

  it('removes the steps of an id\'d descendant too', () => {
    applyEdit(t.root, null, { op: 'setBuilds', args: { ref: 'tools.d4c', builds: [{ sel: '#m-rr', preset: 'fade', t: 0 }] } });
    const r = compose(loadTalk(t.root), { intent: 'delete', ids: ['tc-rr'] });
    expect((r.op.args as { ops: EditParams[] }).ops).toEqual([
      { op: 'deleteElement', args: { id: 'tc-rr' } }, { op: 'setBuilds', args: { ref: 'tools.d4c', builds: null } },
    ]);
    const files = ['talk.json', 'scenes/tools.html'], original = files.map(read);
    const applied = applyEdit(t.root, null, r.op as EditParams);
    expect(read('talk.json')).not.toContain('#m-rr');
    applyInverse(t.root, null, applied.inverse);
    expect(files.map(read)).toEqual(original);
  });

  it('two ids give one batch', () => {
    const r = compose(talk, { intent: 'delete', ids: ['c5-eye', 'tin'] });
    expect(r.op.op).toBe('batch');
    expect((r.op.args as { ops: EditParams[] }).ops).toEqual([
      { op: 'deleteElement', args: { id: 'c5-eye' } }, { op: 'deleteElement', args: { id: 'tin' } },
    ]);
    applyEdit(t.root, null, r.op as EditParams);
    expect(tools()).not.toMatch(/id="(c5-eye|tin)"/);
  });

  it('one address gives a plain deleteElement, which applies to an id-less element and reverts identically', () => {
    const r = compose(talk, { intent: 'delete', ids: ['tin>div.issue'] });
    expect(r.op).toEqual({ op: 'deleteElement', args: { id: 'tin>div.issue' } });
    expect(r.stepRefs).toEqual([]);
    expect(buildResultCheckers['talk.compose'](r)).toEqual([]);
    const original = tools();
    const applied = applyEdit(t.root, null, r.op as EditParams);
    expect(tools()).not.toContain('class="issue"');
    applyInverse(t.root, null, applied.inverse);
    expect(tools()).toBe(original);
  });

  it('reports the class-selector steps of an address', () => {
    applyEdit(t.root, null, { op: 'setBuilds', args: { ref: 'tools.d4c', builds: [{ sel: '#tin .issue', preset: 'fade', t: 0 }, eyeStep] } });
    const r = compose(loadTalk(t.root), { intent: 'delete', ids: ['tin>div.issue'] });
    expect(r.stepRefs).toEqual([{ beat: 'tools.d4c', index: 0, sel: '#tin .issue' }]);
  });

  it('reports the steps of an address\'s id\'d descendants and descendant classes, in its own scene only', () => {
    fs.writeFileSync(path.join(t.root, 'scenes/tools.html'), tools().replace('<div class="it">', '<div class="it" id="qq">'));
    applyEdit(t.root, null, { op: 'setBuilds', args: { ref: 'tools.d4c', builds: [{ sel: '#qq', preset: 'fade', t: 0 }, { sel: '#tin .ilab', preset: 'fade', t: 0 }] } });
    applyEdit(t.root, null, { op: 'setBuilds', args: { ref: 'line.title', builds: [{ sel: '.issue', preset: 'fade', t: 0 }] } });
    const r = compose(loadTalk(t.root), { intent: 'delete', ids: ['tin>div.issue', 'tin>div.issue'] });
    expect(r.stepRefs).toEqual([{ beat: 'tools.d4c', index: 0, sel: '#qq' }, { beat: 'tools.d4c', index: 1, sel: '#tin .ilab' }]);
  });

  it('refuses an unknown id or a bad address with EditError', () => {
    expect(() => compose(talk, { intent: 'delete', ids: ['zzz'] })).toThrow(expect.objectContaining({ name: 'EditError', code: 'no-element' }));
    expect(() => compose(talk, { intent: 'delete', ids: ['tin>Div!'] })).toThrow(expect.objectContaining({ name: 'EditError', code: 'bad-address' }));
  });

  it('the result checker refuses what a delete never gives', () => {
    const check = buildResultCheckers['talk.compose'];
    expect(check({ op: { op: 'batch', args: { title: 'Delete', ops: [{ op: 'deleteElement', args: { id: 'a>div' } }] } }, jsRefs: [] })).not.toEqual([]);
    expect(check({ op: { op: 'batch', args: { title: 'Delete', ops: [{ op: 'setText', args: { id: 'a', html: 'x' } }] } }, jsRefs: [] })).not.toEqual([]);
    const ref = { beat: 'a.b', file: 'f.js', range: [5, 1], method: 'in', sel: null };
    expect(check({ op: { op: 'deleteElement', args: { id: 'a>div' } }, jsRefs: [ref] })).toEqual(['result.jsRefs[0].range: expected [start, end]']);
  });

  it('refuses a set that mixes an address with other keys', () => {
    for (const ids of [['tin>div.issue', 'c5-eye'], ['tin>div.issue', 'tin>h4']]) {
      expect(() => compose(talk, { intent: 'delete', ids })).toThrow(expect.objectContaining({ code: 'compose-address-multi' }));
    }
    const check = buildParamCheckers['talk.compose'];
    expect(check({ intent: 'delete', ids: ['c5-eye', 'tin>h4'] })).toEqual([]);
    expect(check({ intent: 'delete', ids: [] })).toEqual(['params.ids: expected at least one element id or address']);
    expect(check({ intent: 'delete', ids: ['#c5-eye'] })).toEqual(['params.ids[0]: expected an element id or address']);
  });
});

describe('compose duplicate', () => {
  /** Applies a composed insert and returns the talk as it now is on disk, and the new id. */
  const inserted = (kind: 'box' | 'arrow') => {
    const r = compose(talk, { intent: 'insert', kind, beat: 'tools.d4c' }, { rand: zero });
    applyEdit(t.root, null, r.op as EditParams);
    return { now: loadTalk(t.root), id: r.ids[0]! };
  };
  const sceneEl = (file: string, id: string) => sceneElements(read(file)).find((e) => e.id === id);
  const buildsOf = (op: LeafEditParams) => (op.args as { builds: { sel: string }[] }).builds.map((s) => s.sel);

  it('duplicate remaps steps', () => {
    const { now, id } = inserted('box');
    const r = compose(now, { intent: 'duplicate', ids: [id] }, { rand: zero });
    expect(r.ids).toEqual(['c5-x-box-0001']);
    const [paste, enter, exit, ...rest] = opsOf(r);
    expect(rest).toEqual([]);
    expect(paste).toMatchObject({ op: 'pasteElement', args: { id: 'c5-x-box-0001', root: 'c5', dx: 24, dy: 24, made: 'app' } });
    expect(buildsOf(enter!).slice(-2)).toEqual([`#${id}`, '#c5-x-box-0001']);
    expect(exit).toMatchObject({ op: 'setBuilds', args: { ref: 'results.rq1' } });
    expect(buildResultCheckers['talk.compose'](r)).toEqual([]);
    const files = ['talk.json', 'scenes/tools.html'], original = files.map(read);
    const applied = applyEdit(t.root, null, r.op as EditParams);
    expect(sceneEl('scenes/tools.html', 'c5-x-box-0001')?.attrs.get('style')).toContain('left:');
    applyInverse(t.root, null, applied.inverse);
    expect(files.map(read)).toEqual(original);
  });

  it('paste html into another root', () => {
    const html = '<div id="card" style="position:absolute;left:100px;top:50px"><p id="t">Hi</p></div>';
    const r = compose(talk, { intent: 'duplicate', html, root: 'c4', dx: 0, dy: 0 }, { made: 'claude', rand: zero });
    expect(r.op!.args.title).toBe('Paste');
    expect(opsOf(r)).toEqual([{ op: 'pasteElement', args: { id: 'c4-x-box-0000', root: 'c4', html, dx: 0, dy: 0, made: 'claude' } }]);
    applyEdit(t.root, null, r.op as EditParams);
    expect(sceneEl('scenes/dfb.html', 'c4-x-box-0000-t')).toBeDefined();
    expect(sceneEl('scenes/dfb.html', 'c4-x-box-0000')?.attrs.get('data-made')).toBe('claude');
  });

  it('a paste into a root in another chapter copies no setBuilds', () => {
    const { now, id } = inserted('box');
    const r = compose(now, { intent: 'duplicate', ids: [id], root: 'c4' }, { rand: zero });
    expect(opsOf(r).map((o) => o.op)).toEqual(['pasteElement']);
    const html = (opsOf(r)[0]!.args as { html: string }).html;
    expect(opsOf(compose(now, { intent: 'duplicate', html, root: 'c4' })).map((o) => o.op)).toEqual(['pasteElement']);
    expect(opsOf(compose(now, { intent: 'duplicate', html, root: 'c5' })).map((o) => o.op)).toEqual(['pasteElement', 'setBuilds', 'setBuilds']);
  });

  it('duplicating an arrow keeps it an arrow', () => {
    const { now, id } = inserted('arrow');
    const r = compose(now, { intent: 'duplicate', ids: [id] }, { rand: zero });
    expect(r.ids).toEqual(['c5-x-arrow-0001']);
    applyEdit(t.root, null, r.op as EditParams);
    const text = read('scenes/tools.html'), el = sceneEl('scenes/tools.html', 'c5-x-arrow-0001')!;
    const from = (i: string) => readArrow(text.slice(sceneEl('scenes/tools.html', i)!.loc.startOffset, sceneEl('scenes/tools.html', i)!.loc.endOffset))!.from;
    expect(el.tag).toBe('svg');
    expect(from('c5-x-arrow-0001')).toEqual({ x: from(id).x + 24, y: from(id).y + 24 });
  });

  it('an unsafe html fragment returns unsafe-html', () => {
    expect(() => compose(talk, { intent: 'duplicate', html: '<div><iframe srcdoc="x"></iframe></div>', root: 'c5' }))
      .toThrow(expect.objectContaining({ code: 'unsafe-html' }));
  });

  it('two ids give one batch', () => {
    const r = compose(talk, { intent: 'duplicate', ids: ['c5-eye', 'c5-ph'] }, { rand: zero });
    expect(r.ids).toEqual(['c5-x-box-0000', 'c5-x-box-0001']);
    expect(r.op!.args.title).toBe('Duplicate');
    expect(opsOf(r).map((o) => o.op)).toEqual(['pasteElement', 'pasteElement']);
    expect(paramCheckers['talk.edit'](r.op)).toEqual([]);
    const original = read('scenes/tools.html');
    const applied = applyEdit(t.root, null, r.op as EditParams);
    expect(sceneEl('scenes/tools.html', 'c5-x-box-0001')?.tag).toBe('h2');
    applyInverse(t.root, null, applied.inverse);
    expect(read('scenes/tools.html')).toBe(original);
    expect(() => compose(talk, { intent: 'duplicate', ids: ['nope'] })).toThrow(expect.objectContaining({ code: 'no-element' }));
    expect(() => compose(talk, { intent: 'duplicate', ids: ['c5-eye'], html: '<div></div>' })).toThrow(expect.objectContaining({ code: 'bad-intent' }));
  });

  it('copies the steps of an element whose id is __proto__', () => {
    const { id } = inserted('box');
    for (const f of ['talk.json', 'scenes/tools.html']) fs.writeFileSync(path.join(t.root, f), read(f).replaceAll(id, '__proto__'));
    const r = compose(loadTalk(t.root), { intent: 'duplicate', ids: ['__proto__'] }, { rand: zero });
    expect(opsOf(r).map((o) => o.op)).toEqual(['pasteElement', 'setBuilds', 'setBuilds']);
  });

  it('refuses a descendant id the wire cannot address as bad-id', () => {
    for (const d of ['d' + 'x'.repeat(125), 'a b']) {
      const html = `<div id="top"><span id="${d}">a</span></div>`;
      expect(() => compose(talk, { intent: 'duplicate', html, root: 'c5' }), d).toThrow(expect.objectContaining({ code: 'bad-id' }));
    }
  });

  it('copies the steps only of descendants found in the target scene', () => {
    const { now, id } = inserted('box');
    const html = `<div id="c5-eye"><span id="${id}"></span></div>`;
    expect(opsOf(compose(now, { intent: 'duplicate', html, root: 'c5' })).map((o) => o.op)).toEqual(['pasteElement', 'setBuilds', 'setBuilds']);
    expect(opsOf(compose(now, { intent: 'duplicate', html, root: 'c4' })).map((o) => o.op)).toEqual(['pasteElement']);
    const other = compose(now, { intent: 'insert', kind: 'box', beat: 'dfb.needs', root: 'c4' }, { rand: zero });
    applyEdit(t.root, null, other.op as EditParams);
    const foreign = `<div id="c5-eye"><span id="${other.ids[0]}"></span></div>`;
    const ops = opsOf(compose(loadTalk(t.root), { intent: 'duplicate', html: foreign, root: 'c5' }, { rand: zero }));
    expect(ops.map((o) => o.op)).toEqual(['pasteElement']);
  });

  it('checks duplicate params and that the result ids name the new elements', () => {
    const check = buildParamCheckers['talk.compose'];
    expect(check({ intent: 'duplicate', ids: ['c5-eye'], dx: 10, dy: 10, steps: false })).toEqual([]);
    expect(check({ intent: 'duplicate', html: '<div></div>', root: 'c5' })).toEqual([]);
    expect(check({ intent: 'duplicate', ids: ['c5-eye'], html: '<div></div>' })).toEqual(['params: a duplicate takes ids or html with a root']);
    expect(check({ intent: 'duplicate', html: '<div></div>' })).toEqual(['params: a duplicate takes ids or html with a root']);
    const r = compose(talk, { intent: 'duplicate', ids: ['c5-eye'] }, { rand: zero });
    expect(buildResultCheckers['talk.compose']({ ...r, ids: ['c5-eye'] })).toEqual(['result.ids: expected the ids of the new elements']);
  });
});
