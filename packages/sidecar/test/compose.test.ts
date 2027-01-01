// talk.compose insert and id intents (A7.5): the ops they build against issta26, applied in memory.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyPatches, loadTalk, loadTalkFrom, setBuilds, spineSources, validateTalk, type LoadedTalk } from '@sage/core';
import { compose } from '../src/build/compose.ts';
import { applyEdit, computeEdit, foldEdits, overlayHost } from '../src/edit.ts';
import { buildParamCheckers, type ComposedOp, type EditParams } from '../src/protocol.ts';
import { tempTalk } from './helpers.ts';

let t: ReturnType<typeof tempTalk>;
let talk: LoadedTalk;
beforeEach(() => { t = tempTalk(); talk = loadTalk(t.root); });
afterEach(() => t.cleanup());

const zero = () => 0;
const opsOf = (r: ReturnType<typeof compose>) => r.op!.args.ops;

/** Applies composed ops in memory (setBuilds through core, the rest as talk.edit computes them). */
function applyOps(ops: readonly ComposedOp[]): LoadedTalk {
  const e = foldEdits(talk, ops as EditParams[], (cur, p, guard) => {
    const q = p as ComposedOp;
    return q.op === 'setBuilds' ? setBuilds(spineSources(cur), q.args.ref, q.args.builds as never) : computeEdit(cur, p, guard);
  });
  const overlay = new Map(e.patches.map((p) => [p.file, applyPatches(talk.host.read(p.file) ?? '', [p], p.file)]));
  return loadTalkFrom(overlayHost(talk.host, overlay), talk.dir);
}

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
    const next = applyOps(opsOf(r));
    expect(next.chapters.find((c) => c.id === 'tools')!.scene!.text).toContain('id="c5-x-text-0000"');
    expect(validateTalk(next).filter((d) => d.severity === 'error')).toEqual(before);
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
});
