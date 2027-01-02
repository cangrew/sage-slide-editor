// talk.compose insert and id intents (A7.5): the ops they build against issta26, applied through talk.edit.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadTalk, validateTalk, type LoadedTalk } from '@sage/core';
import { compose } from '../src/build/compose.ts';
import { applyEdit, applyInverse } from '../src/edit.ts';
import { buildParamCheckers, buildResultCheckers, paramCheckers, type ComposeDeleteResult, type EditParams } from '../src/protocol.ts';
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
    expect(check({ intent: 'nope' })).toEqual(['params.intent: expected insert, id or delete']);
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

  describe('SVG parts', () => {
    const dfb = () => read('scenes/dfb.html');
    /** A wire layer on dfb.needs: connector #w1 from #need1 to #need2, and its two id-less heads. */
    const wires = () => {
      const layer = '<svg class="x-wires" id="dfb-x-wires"><path id="w1" data-from="need1" data-to="need2" d="M 0 0 L 9 9"/>'
        + '<path data-head-of="w1" d="M 9 9 l -2 0"/><path data-head-of="w1" d="M 9 9 l 0 -2"/><path id="w2" d="M 1 1"/></svg>';
      fs.writeFileSync(path.join(t.root, 'scenes/dfb.html'), dfb().replace('<div class="needg" id="need1"', `${layer}\n    <div class="needg" id="need1"`));
      return loadTalk(t.root);
    };
    /** Applies the composed op, checks it, reverts it and expects every byte back; returns dfb.html as the op left it. */
    const applyAndRevert = (r: ComposeDeleteResult) => {
      expect(buildResultCheckers['talk.compose'](r)).toEqual([]);
      const files = ['talk.json', 'scenes/dfb.html'], original = files.map(read);
      const applied = applyEdit(t.root, null, r.op as EditParams);
      const after = dfb();
      applyInverse(t.root, null, applied.inverse);
      expect(files.map(read)).toEqual(original);
      return after;
    };

    it('an addressed rect gives a plain deleteSvgParts that reverts identically', () => {
      const r = compose(talk, { intent: 'delete', ids: ['need1>svg>rect:2'] });
      expect(r.op).toEqual({ op: 'deleteSvgParts', args: { keys: ['need1>svg>rect:2'] } });
      expect(applyAndRevert(r)).not.toContain('<rect x="14" y="6"');
    });

    it('a connector takes its id-less heads in the same op, one undo step', () => {
      const r = compose(wires(), { intent: 'delete', ids: ['w1'] });
      expect(r.op).toEqual({ op: 'deleteSvgParts', args: { keys: ['w1', 'dfb-x-wires>path:1', 'dfb-x-wires>path:2'] } });
      const after = applyAndRevert(r);
      expect(after).not.toContain('data-head-of');
      expect(after).toContain('<svg class="x-wires" id="dfb-x-wires"><path id="w2" d="M 1 1"/></svg>');
    });

    it('a connector with lifetime steps gives one batch that reverts', () => {
      applyEdit(t.root, null, { op: 'setBuilds', args: { ref: 'dfb.needs', builds: [{ sel: '#w1', preset: 'fade', t: 0 }] } });
      const r = compose(wires(), { intent: 'delete', ids: ['w1', 'need2>svg>rect:0'] });
      expect(r.op).toEqual({ op: 'batch', args: { title: 'Delete', ops: [
        { op: 'deleteSvgParts', args: { keys: ['w1', 'dfb-x-wires>path:1', 'dfb-x-wires>path:2', 'need2>svg>rect:0'] } },
        { op: 'setBuilds', args: { ref: 'dfb.needs', builds: null } },
      ] } });
      const after = applyAndRevert(r);
      expect(after).not.toContain('id="w1"');
    });

    /** Puts markup into dfb.html before #need1 and reloads. */
    const withMarkup = (markup: string) => {
      fs.writeFileSync(path.join(t.root, 'scenes/dfb.html'), dfb().replace('<div class="needg" id="need1"', `${markup}\n    <div class="needg" id="need1"`));
      return loadTalk(t.root);
    };

    it('refuses a connector with too many heads before addressing any of them', () => {
      const next = withMarkup(`<svg class="x-wires" id="zw"><path id="w1"/>${'<path data-head-of="w1" d="M0 0"/>'.repeat(3000)}</svg>`);
      const start = Date.now();
      expect(() => compose(next, { intent: 'delete', ids: ['w1'] })).toThrow(expect.objectContaining({ code: 'too-many-keys' }));
      expect(Date.now() - start).toBeLessThan(1500);
    });

    it('an HTML id inside a deleted SVG part goes with it', () => {
      const next = withMarkup('<svg id="zs"><g id="zg"><foreignObject><div id="zd">x</div></foreignObject></g></svg>');
      const r = compose(next, { intent: 'delete', ids: ['zg', 'zd'] });
      expect(r.op).toEqual({ op: 'deleteSvgParts', args: { keys: ['zg'] } });
      expect(applyAndRevert(r)).not.toContain('id="zd"');
    });

    it('leaves an HTML element that names the connector as its head', () => {
      const next = withMarkup('<svg class="x-wires" id="zw"><path id="w1" d="M 0 0"/></svg><div data-head-of="w1"></div>');
      const r = compose(next, { intent: 'delete', ids: ['w1'] });
      expect(r.op).toEqual({ op: 'deleteSvgParts', args: { keys: ['w1'] } });
      expect(applyAndRevert(r)).toContain('<div data-head-of="w1"></div>');
    });

    it('reports the JS calls that animate an id-less head', () => {
      const js = path.join(t.root, 'beats/dfb.js');
      fs.writeFileSync(js, fs.readFileSync(js, 'utf8').replace("B.in('#c4-h', 1.6, { dur: 1 });", "B.in('#c4-h', 1.6, { dur: 1 });\n  B.in('#dfb-x-wires [data-head-of]', 1.6, { dur: 1 });"));
      const r = compose(wires(), { intent: 'delete', ids: ['w1'] });
      expect(r.jsRefs.map((j) => [j.beat, j.method, j.sel])).toEqual([['dfb.needs', 'in', '#dfb-x-wires [data-head-of]']]);
    });

    it('reports the class-selector steps an SVG address delete leaves', () => {
      fs.writeFileSync(path.join(t.root, 'scenes/dfb.html'), dfb().replace('<rect x="14" y="6"', '<rect class="rz" x="14" y="6"'));
      applyEdit(t.root, null, { op: 'setBuilds', args: { ref: 'dfb.needs', builds: [{ sel: '#need1 .rz', preset: 'fade', t: 0 }, { sel: '#need1', preset: 'fade', t: 0 }] } });
      const r = compose(loadTalk(t.root), { intent: 'delete', ids: ['need1>svg>rect.rz'] });
      expect(r.op).toEqual({ op: 'deleteSvgParts', args: { keys: ['need1>svg>rect.rz'] } });
      expect(r.stepRefs).toEqual([{ beat: 'dfb.needs', index: 0, sel: '#need1 .rz' }]);
    });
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
