// talk.compose insert and id intents (A7.5): the ops they build against issta26, applied through talk.edit.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadTalk, validateTalk, type LoadedTalk } from '@sage/core';
import { compose } from '../src/build/compose.ts';
import { applyEdit, applyInverse } from '../src/edit.ts';
import { buildParamCheckers, buildResultCheckers, paramCheckers, type EditParams } from '../src/protocol.ts';
import { tempTalk } from './helpers.ts';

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
    expect(check({ intent: 'nope' })).toEqual(['params.intent: expected insert or id']);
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
});
