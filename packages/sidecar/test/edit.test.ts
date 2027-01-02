// talk.edit / talk.revert on a temp copy of fixtures/issta26, through Session with the real
// core and the real watcher: every op writes, rebuilds and is labelled 'app'; every inverse
// restores the files byte for byte; a stale inverse is refused.
import fs from 'node:fs';
import path from 'node:path';
import { applyPatches, applyToTexts, loadTalk, loadTalkFrom, memoryHost, parseSpine, readArrow, recordTalk, sceneElements, template, type Edit } from '@sage/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyEdit, applyInverse, computeEdit, foldEdits, sha256, takenIds } from '../src/edit.ts';
import { ErrorCode, RpcError, editParamCheckers, editResultCheckers, paramCheckers, type BuiltParams, type ChangedParams, type EditParams, type EditResult, type LeafEditParams } from '../src/protocol.ts';
import { sageCore } from '../src/sage-core.ts';
import { Session } from '../src/session.ts';
import { FIXTURE, eventually, quiet, tempTalk } from './helpers.ts';

vi.mock('@sage/core', async (orig) => {
  const m = await orig<typeof import('@sage/core')>();
  return { ...m, recordTalk: vi.fn(m.recordTalk) };
});

const SOURCES = (root: string) => {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name), rel = path.relative(root, abs).split(path.sep).join('/');
      if (/^(build|\.sage)(\/|$)/.test(rel)) continue;
      if (e.isDirectory()) walk(abs); else if (!/\.(png|jpe?g|woff2?)$/.test(e.name)) out[rel] = fs.readFileSync(abs, 'utf8');
    }
  };
  walk(root);
  return out;
};

const EYE = { method: 'in', sel: '#c5-eye', nth: 0, text: "B.in('#c5-eye', 0.4, { dur: 0.8, y: 14 })" };
const TIN = { method: 'in', sel: '#tin', nth: 0, text: "B.in('#tin', 0.6, { dur: 1, x: -30, y: 0 })" };
/** A cue inside a forEach in tools.pipeline: locked 'loop', so deleteCue refuses it. */
const MINIS = { method: 'in', sel: null, nth: 0, text: 'B.in(d, p + 0.8 + k * 0.1, { dur: 0.7, y: 16 })' };

/** A selector and option string that would end the string, the inlined <script> block or a line if written raw. */
const HOSTILE = `#x'"</script>\u2028`;
const INERT = String.raw`"#x'\"\u003c/script>\u2028"`;
const GROUP_BOX = { left: 120, top: 110, width: 960, height: 300 };

describe('talk.edit on a temp copy', () => {
  let t: ReturnType<typeof tempTalk>;
  let s: Session;
  const changed: ChangedParams[] = [];
  const built: BuiltParams[] = [];
  beforeAll(async () => {
    t = tempTalk();
    s = new Session({ changed: (p) => changed.push(p), built: (p) => built.push(p) }, sageCore, () => {}, 60);
    await s.open({ path: t.root });
    await new Promise((r) => setTimeout(r, 300)); // FSEvents tail of the copy
  }, 60_000);
  afterAll(async () => { await s.close(); t.cleanup(); });

  const cases: { name: string; p: EditParams; check: (r: EditResult, root: string) => void; assigned?: string }[] = [
    { name: 'setText', p: { op: 'setText', args: { id: 't-g', html: 'How far <b>are</b> we?' } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'scenes/line.html'), 'utf8')).toContain('>How far <b>are</b> we?</h1>') },
    { name: 'setStyle', p: { op: 'setStyle', args: { id: 'c1-bench', style: { top: 870, height: 150, fontSize: 30 } } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'scenes/line.html'), 'utf8')).toContain('style="position:absolute;left:120px;top:870px;width:1500px;height:150px;font-size:30px"') },
    { name: 'setStyle (text)', p: { op: 'setStyle', args: { id: 't-g', style: { color: '#ff2d78', textAlign: 'center', fontWeight: 700, fontStyle: 'italic', textDecoration: 'underline', fontFamily: '"Inter Tight", sans-serif' } } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'scenes/line.html'), 'utf8')).toContain('style="margin-top:8px;font-size:104px;color:#ff2d78;text-align:center;font-weight:700;font-style:italic;text-decoration:underline;font-family:&quot;Inter Tight&quot;, sans-serif"') },
    { name: 'setText (an element without an id)', p: { op: 'setText', args: { id: 'c1-bench>p.sub:1', html: 'Unit tests set the bar.' } },
      check: (_r, root) => { expect(fs.readFileSync(path.join(root, 'scenes/line.html'), 'utf8')).toContain('<p id="c1-bench-sub" class="sub" style="margin-top:10px;font-size:34px">Unit tests set the bar.</p>'); }, assigned: 'c1-bench-sub' },
    { name: 'setAttr', p: { op: 'setAttr', args: { id: 'c1-eye', name: 'title', value: 'APR' } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'scenes/line.html'), 'utf8')).toContain('id="c1-eye" data-a style="position:absolute;left:120px;top:110px" title="APR"') },
    { name: 'insertElement', p: { op: 'insertElement', args: { kind: 'box', root: 'c5', id: 'c5-note', box: { x: 100, y: 200, w: 300, h: 80 }, made: 'claude' } },
      check: (r, root) => { expect(r.changed).toEqual(['scenes/tools.html']); expect(fs.readFileSync(path.join(root, 'scenes/tools.html'), 'utf8')).toContain('<div class="x-box" id="c5-note" data-a data-made="claude" style="position:absolute;left:100px;top:200px;width:300px;height:80px;'); } },
    { name: 'setAttr (an SVG element without an id)', p: { op: 'setAttr', args: { id: 'need1>svg>rect:2', name: 'fill', value: '#ffd60a' } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'scenes/dfb.html'), 'utf8')).toContain('<rect id="need1-rect" x="14" y="6" width="78" height="64" rx="8" fill="#ffd60a" stroke="#1d1d1f" stroke-width="3"/>'),
      assigned: 'need1-rect' },
    { name: 'setSvgAttrs (x and y on an address)', p: { op: 'setSvgAttrs', args: { id: 'need1>svg>rect:2', attrs: { x: 20, y: 7.5 } } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'scenes/dfb.html'), 'utf8')).toContain('<rect id="need1-rect" x="20" y="7.5" width="78" height="64" rx="8" fill="#fff" stroke="#1d1d1f" stroke-width="3"/>'),
      assigned: 'need1-rect' },
    { name: 'setSvgAttrs (nl1 stroke)', p: { op: 'setSvgAttrs', args: { id: 'nl1', attrs: { stroke: '#d93b2b', 'stroke-width': 4 } } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'scenes/dfb.html'), 'utf8')).toContain('<path id="nl1" d="M 905 500 L 650 420" stroke="#d93b2b" stroke-width="4"/>') },
    { name: 'insertSvgElement', p: { op: 'insertSvgElement', args: { parent: 'need1>svg', tag: 'rect', attrs: { id: 'need1-box', x: 10, y: 12, width: 40, height: 30, fill: '#ffd60a' }, index: 0 } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'scenes/dfb.html'), 'utf8')).toContain('<svg viewBox="0 0 160 110"><rect id="need1-box" x="10" y="12" width="40" height="30" fill="#ffd60a"/><rect x="34"') },
    { name: 'deleteSvgParts (two addressed rects)', p: { op: 'deleteSvgParts', args: { keys: ['need1>svg>rect:0', 'need1>svg>rect:2'] } },
      check: (_r, root) => {
        const text = fs.readFileSync(path.join(root, 'scenes/dfb.html'), 'utf8');
        expect(text).toContain('<svg viewBox="0 0 160 110"><rect x="24" y="14" width="78" height="64" rx="8" fill="#fff" stroke="#1d1d1f" stroke-width="3"/><rect x="26" y="20"');
        expect(text).not.toContain('<rect x="34" y="22"');
      } },
    { name: 'insertBeat', p: { op: 'insertBeat', args: { chapter: 'line', index: 1, beat: { id: 'beat-1', label: 'New beat', hold: 2 } } },
      check: (r) => { expect(r.changed).toEqual(['beats/line.js', 'talk.json']); expect(r.holds?.[1]).toMatchObject({ beat: 'line.beat-1', at: 7 }); } },
    { name: 'duplicateBeat', p: { op: 'duplicateBeat', args: { ref: 'line.title', newId: 'title-2' } },
      check: (r) => expect(r.holds?.[1]).toMatchObject({ beat: 'line.title-2', at: 10 }) },
    { name: 'moveBeat', p: { op: 'moveBeat', args: { ref: 'line.fifteen', chapter: 'line', index: 0 } },
      check: (r) => expect(r.holds?.[0]?.beat).toBe('line.fifteen') },
    { name: 'deleteBeat', p: { op: 'deleteBeat', args: { ref: 'line.fifteen' } },
      check: (r) => expect(r.holds?.some((h) => h.beat === 'line.fifteen')).toBe(false) },
    { name: 'setHold', p: { op: 'setHold', args: { ref: 'line.title', hold: 5.5 } },
      check: (r) => expect(r.holds?.[0]?.at).toBe(5.5) },
    { name: 'setNotes', p: { op: 'setNotes', args: { ref: 'line.title', notes: 'Shorter notes.' } },
      check: (_r, root) => expect(JSON.parse(fs.readFileSync(path.join(root, 'talk.json'), 'utf8')).chapters[0].beats[0].notes).toBe('Shorter notes.') },
    { name: 'stretchBeat', p: { op: 'stretchBeat', args: { ref: 'line.title', factor: 2 } },
      check: (r) => { expect(r.holds?.[0]?.at).toBe(10); if (r.inverse.patches.length && r.stretch) { expect(r.stretch.stretched).toBeGreaterThan(3); expect(r.stretch.skipped.length).toBeGreaterThan(0); } } },
    { name: 'setCue', p: { op: 'setCue', args: { ref: 'tools.rr', key: EYE, set: { t: 0.6, opts: { ease: 'inOut', y: null } } } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'beats/tools.js'), 'utf8')).toContain(`B.in('#c5-eye', 0.6, { dur: 0.8, ease: "inOut" });`) },
    { name: 'deleteCue', p: { op: 'deleteCue', args: { ref: 'tools.rr', key: TIN } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'beats/tools.js'), 'utf8')).toContain("y: 14 });\n  B.lib.tools.tool(B, 0, 1.2);") },
    { name: 'insertCue (hostile strings)', p: { op: 'insertCue', args: { ref: 'tools.rr', cue: { method: 'in', sel: HOSTILE, t: 1.5, dur: 0.5, opts: { ease: HOSTILE } } } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'beats/tools.js'), 'utf8')).toContain(`  B.lib.tools.tool(B, 0, 1.2);\n  B.in(${INERT}, 1.5, { dur: 0.5, ease: ${INERT} });\n});`) },
    { name: 'setBeat', p: { op: 'setBeat', args: { ref: 'line.title', props: { label: 'Opening', backup: true } } },
      check: (r) => expect(r.holds?.[0]).toMatchObject({ label: 'Opening', backup: true }) },
    { name: 'setBuilds', p: { op: 'setBuilds', args: { ref: 'tools.d4c', builds: [{ sel: '#c5', effect: 'in', t: 0.5 }] } },
      check: (_r, root) => expect(JSON.parse(fs.readFileSync(path.join(root, 'talk.json'), 'utf8')).chapters[4].beats[2].builds).toEqual([{ sel: '#c5', effect: 'in', t: 0.5 }]) },
    { name: 'setChapter', p: { op: 'setChapter', args: { chapter: 'line', props: { label: 'The line (renamed)', dark: true } } },
      check: (_r, root) => expect(JSON.parse(fs.readFileSync(path.join(root, 'talk.json'), 'utf8')).chapters[0]).toMatchObject({ label: 'The line (renamed)', dark: true }) },
    { name: 'groupElements', p: { op: 'groupElements', args: { ids: ['c1-eye', 'c1-ui'], id: 'c1-pair', box: GROUP_BOX, children: { 'c1-eye': { left: 0, top: 0 }, 'c1-ui': { left: 0, top: 126 } } } },
      check: (_r, root) => {
        const text = fs.readFileSync(path.join(root, 'scenes/line.html'), 'utf8');
        expect(text).toContain('<div id="c1-pair" class="x-group" data-made="app" style="position:absolute;left:120px;top:110px;width:960px;height:300px">');
        expect(text).toContain('id="c1-ui" style="position:absolute;left:0px;top:126px;width:960px"');
      } },
  ];

  it.each(cases)('$name: writes as the app, rebuilds, and the inverse restores every byte', async ({ p, check, assigned }) => {
    await quiet([changed, built]); // nothing from an earlier case may still be in flight
    const before = SOURCES(t.root);
    const nChanged = changed.length, nBuilt = built.length;
    const r = await s.edit(p);
    expect(editResultCheckers['talk.edit'](r)).toEqual([]);
    if (p.op === 'stretchBeat') expect(r.stretch?.stretched).toBeGreaterThan(3);
    expect(r.assigned).toBe(assigned); // only the edit names it, not a redo
    expect(r.ok).toBe(true);
    expect(r.changed.length).toBeGreaterThan(0);
    for (const f of r.changed) expect(r.inverse.digests[f]).toBe(sha256(fs.readFileSync(path.join(t.root, f))));
    expect(built.slice(nBuilt).map((b) => b.trigger)).toEqual(['edit']);
    check(r, t.root);
    const note = await eventually(() => changed.slice(nChanged).find((c) => r.changed.every((f) => c.paths.includes(f))), 8000, 'talk.changed');
    expect(note.source).toBe('app');

    const back = await s.revert(r.inverse);
    expect(SOURCES(t.root)).toEqual(before);
    expect(back.changed).toEqual(r.changed);
    await eventually(() => changed.slice(nChanged).filter((c) => c.source === 'app').length >= 2, 8000, 'revert talk.changed');
    expect(changed.slice(nChanged).every((c) => c.source === 'app')).toBe(true);
    // redo: the revert's inverse re-applies the edit
    const redo = await s.revert(back.inverse);
    check(redo, t.root);
    await s.revert(redo.inverse);
    expect(SOURCES(t.root)).toEqual(before);
    await quiet([changed, built]); // let the watcher drain before checking and before the next case
    expect(built.slice(nBuilt).every((b) => b.trigger === 'edit')).toBe(true);
  }, 30_000);

  /** Runs an edit, reverts it, expects every source byte back, and returns tools.html as the edit left it. */
  const editAndRevert = async (p: EditParams) => {
    await quiet([changed, built]);
    const before = SOURCES(t.root);
    const r = await s.edit(p);
    expect(editResultCheckers['talk.edit'](r)).toEqual([]);
    const after = SOURCES(t.root)['scenes/tools.html']!;
    await s.revert(r.inverse);
    expect(SOURCES(t.root)).toEqual(before);
    await quiet([changed, built]);
    return { r, after, at: (needle: string) => after.indexOf(needle) };
  };

  it('deleteElement removes #c5-eye in one patch, and reverting restores every byte', async () => {
    const { r, after } = await editAndRevert({ op: 'deleteElement', args: { id: 'c5-eye' } });
    expect(r.inverse.patches).toHaveLength(1);
    expect(after).not.toContain('id="c5-eye"');
  });

  it('deleteElement on an id-less element by address is one patch and one undo', async () => {
    const { r, after } = await editAndRevert({ op: 'deleteElement', args: { id: 'tin>h4' } });
    expect(r.inverse.patches).toHaveLength(1);
    expect(r.assigned).toBeUndefined();
    expect(after).not.toContain('Each bug, five tools');
  });

  it('reorderElement restacks on tools.html, to a direction, to an index and by address', async () => {
    const front = await editAndRevert({ op: 'reorderElement', args: { id: 'c5-eye', to: 'front' } });
    expect(front.at('id="c5-eye"')).toBeGreaterThan(front.at('id="lb1"'));
    const second = await editAndRevert({ op: 'reorderElement', args: { id: 'c5-eye', to: { index: 1 } } });
    expect(second.at('id="tin"')).toBeLessThan(second.at('id="c5-eye"'));
    expect(second.at('id="c5-eye"')).toBeLessThan(second.at('id="tc-rr"'));
    const addressed = await editAndRevert({ op: 'reorderElement', args: { id: 'tin>div.issue', to: 'back' } });
    expect(addressed.r.assigned).toMatch(/^tin-/);
    expect(addressed.at('class="issue"')).toBeLessThan(addressed.at('<h4>'));
  });

  it('a reorder by address that moves nothing writes no id and no patch', () => {
    const e = computeEdit(loadTalk(t.root), { op: 'reorderElement', args: { id: 'fg>svg', to: 'back' } });
    expect(e.patches).toEqual([]);
    expect(e.assigned).toBeUndefined();
  });

  it('refuses a reorder to an unknown direction', async () => {
    await expect(s.edit({ op: 'reorderElement', args: { id: 'c5-eye', to: 'top' as never } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'bad-order' } });
  });
  it('group then ungroup restores every byte, and each inverse undoes its step', async () => {
    await quiet([changed, built]);
    const before = SOURCES(t.root);
    const g = await s.edit({ op: 'groupElements', args: { ids: ['c1-bench', 'c1-ui'], id: 'c1-pair', box: { left: 120, top: 236, width: 1500, height: 794 },
      children: { 'c1-bench': { left: 0, top: 644 }, 'c1-ui': { left: 0, top: 0 } } } });
    const grouped = SOURCES(t.root);
    const u = await s.edit({ op: 'ungroupElement', args: { id: 'c1-pair', children: { 'c1-bench': { left: 120, top: 880 }, 'c1-ui': { left: 120, top: 236 } } } });
    expect(editResultCheckers['talk.edit'](u)).toEqual([]);
    expect(u.changed).toEqual(['scenes/line.html']);
    expect(SOURCES(t.root)).toEqual(before);
    await s.revert(u.inverse);
    expect(SOURCES(t.root)).toEqual(grouped);
    await s.revert(g.inverse);
    expect(SOURCES(t.root)).toEqual(before);
    await expect(s.edit({ op: 'ungroupElement', args: { id: 'c1-eye', children: {} } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'no-members' } });
    await quiet([changed, built]);
  }, 30_000);

  it('an edit that changes nothing writes nothing and does not build', async () => {
    const nBuilt = built.length;
    const r = await s.edit({ op: 'setStyle', args: { id: 'c1-eye', style: { left: 120 } } });
    expect(r).toEqual({ inverse: { patches: [], digests: {} }, changed: [], ok: true, diagnostics: [] });
    expect(built.length).toBe(nBuilt);
  });

  it('refuses a stale inverse (conflict) and leaves the external edit alone', async () => {
    const r = await s.edit({ op: 'setText', args: { id: 'c1-eye', html: 'Sixteen years' } });
    const scene = path.join(t.root, 'scenes/line.html');
    const external = fs.readFileSync(scene, 'utf8').replace('Sixteen years', 'Seventeen years');
    fs.writeFileSync(scene, external);
    await expect(s.revert(r.inverse)).rejects.toMatchObject({ code: ErrorCode.EditConflict, data: { files: ['scenes/line.html'] } });
    expect(fs.readFileSync(scene, 'utf8')).toBe(external);
    const ext = await eventually(() => changed.find((c) => c.source === 'external' && c.paths.includes('scenes/line.html')), 8000, 'external change');
    expect(ext.source).toBe('external');
  });

  it('reports core errors as EditFailed with the core code', async () => {
    await expect(s.edit({ op: 'setText', args: { id: 'c1-dots', html: 'x' } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'no-element' } });
    await expect(s.edit({ op: 'setHold', args: { ref: 'line.nope', hold: 1 } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'no-beat' } });
    await expect(s.edit({ op: 'setText', args: { id: 'c1-eye', html: 'x', scene: 'scenes/nope.html' } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'no-scene' } });
    await expect(s.edit({ op: 'insertCue', args: { ref: 'tools.rr', cue: { method: 'anim', sel: '#a', t: 1 } } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'cue-bad-method' } });
    await expect(s.edit({ op: 'insertCue', args: { ref: 'tools.rr', cue: { method: 'in', sel: '#a', t: 1, opts: { ease: 3 } } } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'cue-unsafe-value' } });
    for (const cue of [{ method: 'show', sel: null, t: 0 }, { method: 'type', sel: '#a', t: 1 }]) {
      await expect(s.edit({ op: 'insertCue', args: { ref: 'tools.rr', cue } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'cue-unsafe-value' } });
    }
    await expect(s.edit({ op: 'deleteCue', args: { ref: 'tools.pipeline', key: MINIS } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'cue-locked' } });
    await expect(s.edit({ op: 'setAttr', args: { id: 'c1-eye', name: 'onclick', value: 'x()' } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'unsafe-attr' } });
    await expect(s.edit({ op: 'setAttr', args: { id: 'c1-eye', name: 'href', value: ' JaVaScript:alert(1)' } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'unsafe-attr' } });
    const group = (args: Partial<Extract<EditParams, { op: 'groupElements' }>['args']>): EditParams =>
      ({ op: 'groupElements', args: { ids: ['c1-eye'], id: 'c1-g', box: GROUP_BOX, children: { 'c1-eye': { left: 0, top: 0 } }, ...args } });
    await expect(s.edit(group({ box: { ...GROUP_BOX, width: -1 } }))).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'bad-box' } });
    await expect(s.edit(group({ made: 'user' as 'app' }))).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'bad-made' } });
    await expect(s.edit(group({ id: 'c1-ui' }))).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'id-taken' } });
    // #wsvg lives in layers.html, not in the scene of #need1: the new id must be unique across the talk
    await expect(s.edit({ op: 'insertSvgElement', args: { parent: 'need1>svg', tag: 'rect', attrs: { id: 'wsvg' } } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'duplicate-id' } });
    const dfb = path.join(t.root, 'scenes/dfb.html'), dfbBefore = fs.readFileSync(dfb, 'utf8');
    await expect(s.edit({ op: 'insertSvgElement', args: { parent: 'need1>svg', tag: 'script' } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'bad-tag' } });
    await expect(s.edit({ op: 'setSvgAttrs', args: { id: 'need1>svg>rect:0', attrs: { fill: 'url(#x)' } } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'bad-value' } });
    expect(fs.readFileSync(dfb, 'utf8')).toBe(dfbBefore); // a refused diagram op writes no byte
    // #need1 is in dfb.html and #qm in layers.html: one deleteSvgParts edits one scene
    await expect(s.edit({ op: 'deleteSvgParts', args: { keys: ['need1>svg>rect:0', 'qm'] } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'cross-scene' } });
    await expect(s.edit({ op: 'deleteSvgParts', args: { keys: ['nl1', 'wsvg>g:0'], scene: 'scenes/dfb.html' } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'no-element' } });
    // the bound holds before any scene lookup, for callers that skip the wire check
    const many = Array.from({ length: 201 }, (_, i) => `missing${i}`);
    await expect(s.edit({ op: 'deleteSvgParts', args: { keys: many } })).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'too-many-keys' } });
  });

  it('refuses inverses that reach outside the talk or lack digests', () => {
    expect(() => applyInverse(t.root, null, { patches: [{ file: '../x.html', range: [0, 0], newText: 'x' }], digests: { '../x.html': 'a'.repeat(64) } })).toThrow(/not a source file/);
    expect(() => applyInverse(t.root, null, { patches: [{ file: 'build/index.html', range: [0, 0], newText: 'x' }], digests: { 'build/index.html': 'a'.repeat(64) } })).toThrow(/not a source file/);
    expect(() => applyInverse(t.root, null, { patches: [{ file: 'talk.json', range: [0, 0], newText: 'x' }], digests: {} })).toThrow(/no digest/);
  });
});

describe('foldEdits (batch over an overlay host)', () => {
  let t: ReturnType<typeof tempTalk>;
  let before: Record<string, string>;
  beforeAll(() => { t = tempTalk(); before = SOURCES(t.root); });
  afterAll(() => t.cleanup());
  beforeEach(() => { vi.mocked(recordTalk).mockClear(); });

  const fold = (ops: EditParams[], compute = computeEdit) => foldEdits(loadTalk(t.root), ops, compute);
  const code = (fn: () => unknown) => {
    try { fn(); } catch (e) { return e instanceof RpcError ? { code: (e.data as { code?: string } | undefined)?.code, message: e.message } : { code: 'other', message: String(e) }; }
    return undefined;
  };
  /** Applies the edit in memory, then its inverse, and expects every byte back. */
  const roundTrip = (e: Edit) => {
    const after = applyToTexts(before, e.patches);
    expect(applyToTexts(after, e.inverse)).toEqual(before);
    return after;
  };

  it('folds steps across scenes and talk.json, and the inverse restores every byte', () => {
    const e = fold([
      { op: 'setStyle', args: { id: 'bugchip', style: { left: 900 } } },
      { op: 'setStyle', args: { id: 'tin', style: { top: 40 } } },
      { op: 'setHold', args: { ref: 'line.title', hold: 5.5 } },
    ]);
    expect([...new Set(e.patches.map((p) => p.file))].sort()).toEqual(['scenes/dfb.html', 'scenes/tools.html', 'talk.json']);
    const after = roundTrip(e);
    expect(after['scenes/dfb.html']).toContain('left:900px');
    expect(SOURCES(t.root)).toEqual(before); // inert: nothing is written
  });

  it('runs each step against the result of the earlier ones', () => {
    const after = roundTrip(fold([
      { op: 'setText', args: { id: 't-g', html: 'One' } },
      { op: 'setText', args: { id: 't-g', html: 'One <b>two</b>' } },
      { op: 'setStyle', args: { id: 't-g', style: { fontSize: 90 } } },
    ]));
    expect(after['scenes/line.html']).toContain('font-size:90px">One <b>two</b></h1>');
  });

  it('insertBeat then setNotes on the new beat carries the motion stub', () => {
    const e = fold([
      { op: 'insertBeat', args: { chapter: 'line', index: 1, beat: { id: 'beat-1', label: 'New beat' } } },
      { op: 'setNotes', args: { ref: 'line.beat-1', notes: 'Fresh notes.' } },
    ]);
    expect(e.inverse.map((p) => p.file).sort()).toEqual(['beats/line.js', 'talk.json']);
    const after = roundTrip(e);
    expect(after['beats/line.js']).toContain("Talk.beat('line.beat-1'");
    expect(JSON.parse(after['talk.json']!).chapters[0].beats[1]).toMatchObject({ id: 'beat-1', notes: 'Fresh notes.' });
  });

  it('names the failing step and changes nothing', () => {
    const r = code(() => fold([
      { op: 'setHold', args: { ref: 'line.title', hold: 3 } },
      { op: 'setHold', args: { ref: 'line.nope', hold: 1 } },
    ]));
    expect(r).toMatchObject({ code: 'no-beat', message: expect.stringContaining('step 2') });
    expect(SOURCES(t.root)).toEqual(before);
    const thrown = code(() => fold([{ op: 'setHold', args: { ref: 'line.title', hold: 3 } }], () => { throw new (class extends Error {})('x'); }));
    expect(thrown?.code).toBe('other'); // only RpcError and EditError are wrapped
  });

  it('refuses nested batches, stretchBeat, addresses and bad sizes', () => {
    const hold: EditParams = { op: 'setHold', args: { ref: 'line.title', hold: 3 } };
    expect(code(() => fold([hold, { op: 'batch', args: { ops: [] } } as unknown as EditParams]))).toMatchObject({ code: 'batch-nested', message: expect.stringContaining('step 2') });
    expect(code(() => fold([{ op: 'stretchBeat', args: { ref: 'line.title', factor: 2 } }]))?.code).toBe('batch-op');
    expect(code(() => fold([]))?.code).toBe('batch-size');
    expect(code(() => fold(Array.from({ length: 201 }, () => hold)))?.code).toBe('batch-size');
    expect(code(() => fold(Array.from({ length: 200 }, () => hold)))).toBeUndefined();
  });

  it('refuses an element op on an address, not a plain id or a non-element id', () => {
    expect(code(() => fold([{ op: 'setStyle', args: { id: 'c1-bench>p.sub:1', style: { top: 1 } } }]))?.code).toBe('batch-address');
    expect(code(() => fold([{ op: 'deleteElement', args: { id: 'tin>h4' } }]))?.code).toBe('batch-address');
    expect(code(() => fold([{ op: 'reorderElement', args: { id: 'tin>h4', to: 'front' } }]))?.code).toBe('batch-address');
    expect(code(() => fold([{ op: 'setStyle', args: { id: 'c1-eye', style: { top: 100 } } }]))).toBeUndefined();
    const cue = { op: 'setCue', args: { id: 'line>title' } } as unknown as EditParams;
    const noop = (): Edit => ({ patches: [], inverse: [] });
    expect(code(() => fold([cue], noop))).toBeUndefined();
  });

  it('records the talk once for 50 setText steps, and still refuses runtime text', () => {
    const steps: EditParams[] = Array.from({ length: 50 }, (_, i) => ({ op: 'setText', args: { id: 't-g', html: `Take ${i}` } }));
    const after = roundTrip(fold(steps));
    expect(after['scenes/line.html']).toContain('>Take 49</h1>');
    expect(vi.mocked(recordTalk)).toHaveBeenCalledTimes(1);
    expect(code(() => fold([steps[0]!, { op: 'setText', args: { id: 'n50', html: '12' } }]))).toMatchObject({ code: 'runtime-text', message: expect.stringContaining('step 2') });
  });

  it('records once even when steps patch motion files between text edits', () => {
    const steps = Array.from({ length: 5 }, (_, i): EditParams[] => [
      { op: 'insertBeat', args: { chapter: 'line', index: 1, beat: { id: `beat-${i}`, label: 'New beat' } } },
      { op: 'setText', args: { id: 't-g', html: `Take ${i}` } },
    ]).flat();
    roundTrip(fold(steps));
    expect(vi.mocked(recordTalk)).toHaveBeenCalledTimes(1);
  });

  it('checks text against the talk the batch leaves, so a later scene step cannot slip it past', () => {
    const r = code(() => fold([
      { op: 'setText', args: { id: 't-g', html: 'A' } },
      { op: 'setAttr', args: { id: 'verd', name: 'id', value: 'verd0' } },
      { op: 'setText', args: { id: 'c3-none', html: '<span class="verdict"><i id="zi">·</i>X</span>' } },
      { op: 'setAttr', args: { id: 'c3-none', name: 'id', value: 'verd' } },
      { op: 'setText', args: { id: 'zi', html: 'typed by hand' } },
    ]));
    expect(r).toMatchObject({ code: 'runtime-text', message: expect.stringContaining('step 3') });
  });

  it('accepts a batch of setCue and setHold, and the inverse restores every byte', () => {
    const ops: LeafEditParams[] = [
      { op: 'setCue', args: { ref: 'tools.rr', key: EYE, set: { dur: 1.2 } } },
      { op: 'setHold', args: { ref: 'line.title', hold: 4 } },
    ];
    expect(paramCheckers['talk.edit']({ op: 'batch', args: { title: 'Retime', ops } })).toEqual([]);
    const e = computeEdit(loadTalk(t.root), { op: 'batch', args: { title: 'Retime', ops } });
    expect([...new Set(e.patches.map((p) => p.file))].sort()).toEqual(['beats/tools.js', 'talk.json']);
    expect(roundTrip(e)['beats/tools.js']).toContain("B.in('#c5-eye', 0.4, { dur: 1.2, y: 14 });");
  });

  it('insertCue creates a registration for a beat with none, and the inverse restores every byte', () => {
    const OH = "Talk.beat('tools.oh', (B) => B.lib.tools.tool(B, 4, 0.4));    // @158.1\n\n";
    expect(before['beats/tools.js']).toContain(OH);
    const texts = { ...before, 'beats/tools.js': before['beats/tools.js']!.replace(OH, '') };
    const e = computeEdit(loadTalkFrom(memoryHost(texts)), { op: 'insertCue', args: { ref: 'tools.oh', cue: { method: 'show', sel: HOSTILE, t: 0.5 } } });
    const after = applyToTexts(texts, e.patches);
    expect(applyToTexts(after, e.inverse)).toEqual(texts);
    expect(after['beats/tools.js']).toContain(`Talk.beat('tools.oh', (B) => {\n  B.show(${INERT}, 0.5);\n});\n`);
    expect(JSON.parse(INERT)).toBe(HOSTILE); // the literal reads back as the value, and holds no raw '<' or U+2028
    expect(INERT).not.toMatch(/[<\u2028]/);
  });

  it('computeEdit runs a batch op as one fold', () => {
    const ops: EditParams[] = [{ op: 'setStyle', args: { id: 'tin', style: { top: 40 } } }, { op: 'setHold', args: { ref: 'line.title', hold: 2 } }];
    const e = computeEdit(loadTalk(t.root), { op: 'batch', args: { title: 'Group', ops: ops as LeafEditParams[] } });
    expect(e).toEqual(fold(ops));
  });
});

describe('setArrow on an inserted arrow', () => {
  let t: ReturnType<typeof tempTalk>;
  let before: Record<string, string>;
  const scene = 'scenes/line.html';
  const arrow = template('arrow', { id: 'arrow-1', from: { x: 200, y: 300 }, to: { x: 600, y: 300 } })
    .replace(' style="', ' data-name="Flow" style="').replace('color:var(--ink)', 'color:#c33');
  beforeAll(() => {
    t = tempTalk();
    const abs = path.join(t.root, scene), text = fs.readFileSync(abs, 'utf8'), at = text.lastIndexOf('</div>');
    fs.writeFileSync(abs, `${text.slice(0, at)}${arrow}\n${text.slice(at)}`);
    before = SOURCES(t.root);
  });
  afterAll(() => t.cleanup());

  const move: EditParams = { op: 'setArrow', args: { id: 'arrow-1', from: { x: 200, y: 300 }, to: { x: 480, y: 120 } } };
  const svgOf = (text: string) => text.slice(text.indexOf('<svg class="x-arrow" id="arrow-1"'), text.indexOf('</svg>', text.indexOf('id="arrow-1"')) + 6);
  const failure = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof RpcError ? (e.data as { code?: string }).code : 'other'; } return undefined; };

  it('moves an endpoint, keeps id, data-made, data-name and colour, and reverts byte for byte', () => {
    const r = applyEdit(t.root, null, move);
    expect(r.changed).toEqual([scene]);
    const svg = svgOf(fs.readFileSync(path.join(t.root, scene), 'utf8'));
    expect(readArrow(svg)).toEqual({ from: { x: 200, y: 300 }, to: { x: 480, y: 120 }, head: 'end', width: 2 });
    expect(svg).toMatch(/^<svg class="x-arrow" id="arrow-1" data-a data-made="app" data-head="end" viewBox="[^"]+" data-name="Flow" style=/);
    expect(svg).toContain('color:#c33');
    applyInverse(t.root, null, r.inverse);
    expect(SOURCES(t.root)).toEqual(before);
  });

  it('refuses a NaN point and width 0', () => {
    const check = paramCheckers['talk.edit'];
    expect(check(move)).toEqual([]);
    expect(check({ op: 'setArrow', args: { ...move.args, from: { x: Number.NaN, y: 0 } } })).toEqual(['params.args.from: expected a point {x, y} of finite numbers']);
    expect(check({ op: 'setArrow', args: { ...move.args, width: 0 } })).toEqual(['params.args.width: expected a number from 1 to 24']);
    expect(check({ op: 'setArrow', args: { ...move.args, head: 'start' } })).toEqual(['params.args.head: expected end, both or none']);
    expect(failure(() => computeEdit(loadTalk(t.root), { op: 'setArrow', args: { ...move.args, width: 0 } } as EditParams))).toBe('bad-arrow');
    expect(failure(() => computeEdit(loadTalk(t.root), { op: 'setArrow', args: { ...move.args, id: 't-g' } }))).toBe('not-arrow');
  });

  it('works inside a batch', () => {
    const e = foldEdits(loadTalk(t.root), [move, { op: 'setArrow', args: { id: 'arrow-1', from: { x: 100, y: 100 }, to: { x: 480, y: 120 }, head: 'both', width: 4 } }, { op: 'setHold', args: { ref: 'line.title', hold: 2 } }]);
    const after = applyToTexts(before, e.patches);
    expect(readArrow(svgOf(after[scene]!))).toEqual({ from: { x: 100, y: 100 }, to: { x: 480, y: 120 }, head: 'both', width: 4 });
    expect(applyToTexts(after, e.inverse)).toEqual(before);
  });
});

describe('foldEdits on a scene named __proto__', () => {
  let t: ReturnType<typeof tempTalk>;
  beforeAll(() => {
    t = tempTalk();
    fs.renameSync(path.join(t.root, 'scenes/line.html'), path.join(t.root, '__proto__'));
    const talk = path.join(t.root, 'talk.json');
    fs.writeFileSync(talk, fs.readFileSync(talk, 'utf8').replace('"scene": "scenes/line.html"', '"scene": "__proto__"'));
  });
  afterAll(() => t.cleanup());

  it('keeps the change to that file', () => {
    const e = foldEdits(loadTalk(t.root), [
      { op: 'setText', args: { id: 't-g', html: 'One' } },
      { op: 'setHold', args: { ref: 'line.title', hold: 4 } },
    ]);
    expect([...new Set(e.patches.map((p) => p.file))].sort()).toEqual(['__proto__', 'talk.json']);
    expect(applyPatches(fs.readFileSync(path.join(t.root, '__proto__'), 'utf8'), e.patches, '__proto__')).toContain('>One</h1>');
  });
});

describe('takenIds', () => {
  it('collects the ids of every scene file of issta26', () => {
    const talk = loadTalk(FIXTURE);
    const taken = takenIds(talk);
    const scenes = [talk.layers, ...talk.chapters.map((c) => c.scene), talk.publicChapter?.scene].filter((f) => f !== undefined && f !== null);
    expect(scenes.length).toBeGreaterThan(1);
    for (const f of scenes) {
      const ids = sceneElements(f.text).flatMap((e) => (e.id ? [e.id] : []));
      expect(ids.length, f.path).toBeGreaterThan(0);
      for (const id of ids) expect(taken.has(id), `${f.path} #${id}`).toBe(true);
    }
  });
});

describe('the motion guard on group and ungroup', () => {
  const NEEDS: EditParams = { op: 'groupElements', args: { ids: ['need1', 'need2'], id: 'needs', box: { left: 420, top: 300, width: 920, height: 260 },
    children: { need1: { left: 0, top: 0 }, need2: { left: 760, top: 0 } } } };
  const DFB = 'scenes/dfb.html';
  /** A temp issta26 copy whose beats/dfb.js went through `patch`. */
  const copyWith = (patch: (js: string) => string) => {
    const t = tempTalk();
    const js = path.join(t.root, 'beats/dfb.js');
    const before = fs.readFileSync(js, 'utf8');
    const after = patch(before);
    expect(after).not.toBe(before);
    fs.writeFileSync(js, after);
    return t;
  };
  // The same elements before grouping, but `#c4 > .needg` no longer matches #need1 and #need2 inside the wrapper.
  const bySelector = (js: string) => js.replace("'#c4-h, #bugchip, #need1, #need2, #need3, #need4, #need5, #needlines'", "'#c4-h, #bugchip, #c4 > .needg, #needlines'");

  it('accepts grouping #need1 and #need2 on the unpatched copy', () => {
    const t = tempTalk();
    try {
      const before = fs.readFileSync(path.join(t.root, DFB), 'utf8');
      const r = applyEdit(t.root, null, NEEDS);
      expect(r.changed).toEqual([DFB]);
      applyInverse(t.root, null, r.inverse);
      expect(fs.readFileSync(path.join(t.root, DFB), 'utf8')).toBe(before);
    } finally { t.cleanup(); }
  });

  it('refuses grouping on the patched dfb.js copy for every author, and writes nothing', () => {
    const t = copyWith(bySelector);
    try {
      const before = fs.readFileSync(path.join(t.root, DFB), 'utf8');
      for (const author of ['app', 'claude'] as const) {
        expect(() => applyEdit(t.root, null, NEEDS, author)).toThrow(expect.objectContaining({ code: ErrorCode.EditFailed, data: expect.objectContaining({ code: 'motion-selection-changed' }) }));
      }
      expect(fs.readFileSync(path.join(t.root, DFB), 'utf8')).toBe(before);
    } finally { t.cleanup(); }
  });

  it('refuses grouping when only the public cut\'s motion stops selecting a member', () => {
    const t = tempTalk();
    try {
      const js = path.join(t.root, 'beats/end.js');
      fs.writeFileSync(js, fs.readFileSync(js, 'utf8').replace("B.in('#end-eye',", "B.in('#end > #end-eye',"));
      const endTop: EditParams = { op: 'groupElements', args: { ids: ['end-eye', 'end-h'], id: 'endtop', box: { left: 200, top: 200, width: 1500, height: 300 },
        children: { 'end-eye': { left: 0, top: 0 }, 'end-h': { left: 0, top: 60 } } } };
      expect(() => applyEdit(t.root, null, endTop, 'claude')).toThrow(expect.objectContaining({ data: expect.objectContaining({ code: 'motion-selection-changed' }) }));
    } finally { t.cleanup(); }
  });

  it('refuses grouping when a motion script cannot run headless, instead of passing vacuously', () => {
    const t = copyWith((js) => `new ResizeObserver(() => {});\n${bySelector(js)}`);
    try {
      expect(() => applyEdit(t.root, null, NEEDS, 'claude')).toThrow(expect.objectContaining({ data: expect.objectContaining({ code: 'motion-unverifiable' }) }));
    } finally { t.cleanup(); }
  });

  it('refuses a group that reorders what a call selects, and keeps the refusal short', () => {
    const t = tempTalk();
    try {
      const n13: EditParams = { op: 'groupElements', args: { ids: ['need1', 'need3'], id: 'n13', box: { left: 330, top: 300, width: 1000, height: 600 },
        children: { need1: { left: 90, top: 0 }, need3: { left: 0, top: 300 } } } };
      let message = '';
      try { applyEdit(t.root, null, n13, 'claude'); } catch (e) { message = (e as Error).message; expect(e).toMatchObject({ data: { code: 'motion-selection-changed' } }); }
      expect(message).toContain('dfb.sources#0');
      expect(message.length).toBeLessThan(400);
    } finally { t.cleanup(); }
  });
});

describe('insertElement', () => {
  const talk = loadTalk(FIXTURE);
  const box = { x: 10, y: 20, w: 30, h: 40 };
  const fail = (p: EditParams) => {
    try { computeEdit(talk, p); } catch (e) { return (e as RpcError).data; }
    return undefined;
  };

  it('refuses an id another scene already has, and a root in the layers file', () => {
    expect(fail({ op: 'insertElement', args: { kind: 'text', root: 'c5', id: 'bugchip', box, text: 'x' } })).toEqual({ code: 'duplicate-id' });
    expect(fail({ op: 'insertElement', args: { kind: 'box', root: 'whtml', id: 'w-new', box } })).toEqual({ code: 'layers-root' });
    expect(fail({ op: 'insertElement', args: { kind: 'box', root: 'nope', id: 'w-new', box } })).toEqual({ code: 'no-element' });
  });

  it('refuses a script, data, network, absolute or parent path as an image src, and an image without src', () => {
    const image = (src?: string) => fail({ op: 'insertElement', args: { kind: 'image', root: 'c5', id: 'c5-img', box, ...(src === undefined ? {} : { src }), made: 'claude' } });
    for (const src of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\tscript:alert(1)', 'vbscript:msgbox(1)', 'data:text/html,<script>1</script>', '\\\\evil.test/x.png', '/\\evil.test/x.png', '/etc/passwd', '../x.png']) {
      expect(image(src), src).toEqual({ code: 'unsafe-attr' });
    }
    expect(image()).toEqual({ code: 'bad-element' });
    expect(fail({ op: 'insertElement', args: { kind: 'box', root: 'c5-eye', id: 'c5-new', box } })).toEqual({ code: 'no-root' });
  });

  it('checks kind, made and box at the params checker', () => {
    const check = (args: Record<string, unknown>) => editParamCheckers['talk.edit']({ op: 'insertElement', args: { kind: 'box', root: 'c5', id: 'n1', box, ...args } });
    expect(check({ alt: 'A box', made: 'app' })).toEqual([]);
    expect(check({ made: 'robot' })).toEqual(['params.args.made: expected app or claude']);
    expect(check({ kind: 'line' })).toHaveLength(1);
    expect(check({ box: { x: 1, y: 2, w: 3 } })).toHaveLength(1);
    expect(check({ id: 'c5>div' })).toHaveLength(1);
  });

  it('inserts an arrow into #c5 as one x-arrow root, and reverts identically', () => {
    const e = computeEdit(talk, { op: 'insertElement', args: { kind: 'arrow', root: 'c5', id: 'c5-arrow', arrow: { from: { x: 200, y: 300 }, to: { x: 600, y: 300 } } } });
    const before = { 'scenes/tools.html': talk.chapters.find((c) => c.scene?.path === 'scenes/tools.html')!.scene!.text };
    const after = applyToTexts(before, e.patches)['scenes/tools.html']!;
    const [el, ...rest] = sceneElements(after).filter((x) => x.id === 'c5-arrow');
    expect(rest).toEqual([]);
    expect([el!.tag, el!.attrs.get('class'), el!.attrs.get('data-made')]).toEqual(['svg', 'x-arrow', 'app']);
    expect(readArrow(after.slice(el!.loc.startOffset, el!.loc.endOffset))).toEqual({ from: { x: 200, y: 300 }, to: { x: 600, y: 300 }, head: 'end', width: 2 });
    expect(applyToTexts({ 'scenes/tools.html': after }, e.inverse)).toEqual(before);
  });

  it('refuses an arrow with a box or without its points, and a box kind with arrow points', () => {
    const arrow = { from: { x: 0, y: 0 }, to: { x: 9, y: 9 } };
    const check = (args: Record<string, unknown>) => editParamCheckers['talk.edit']({ op: 'insertElement', args: { root: 'c5', id: 'n1', ...args } });
    expect(check({ kind: 'arrow', arrow })).toEqual([]);
    expect(check({ kind: 'arrow', arrow: { ...arrow, head: 'none', width: 24 } })).toEqual([]);
    expect(check({ kind: 'arrow', arrow, box })).toHaveLength(1);
    expect(check({ kind: 'arrow' })).toHaveLength(1);
    expect(check({ kind: 'arrow', arrow: { from: arrow.from } })).toHaveLength(1);
    expect(check({ kind: 'arrow', arrow: { ...arrow, width: 0 } })).toHaveLength(1);
    expect(check({ kind: 'box', box, arrow })).toHaveLength(1);
    expect(check({ kind: 'box' })).toHaveLength(1);
    expect(fail({ op: 'insertElement', args: { kind: 'arrow', root: 'c5', id: 'c5-a', arrow, box } })).toEqual({ code: 'bad-element' });
    expect(fail({ op: 'insertElement', args: { kind: 'arrow', root: 'c5', id: 'c5-a' } })).toEqual({ code: 'bad-element' });
    expect(fail({ op: 'insertElement', args: { kind: 'arrow', root: 'c5', id: 'c5-a', arrow: { from: arrow.from, to: arrow.from } } })).toEqual({ code: 'bad-element' });
  });

  it('a batch inserts then styles the new id, and reverts byte for byte', () => {
    const e = foldEdits(talk, [
      { op: 'insertElement', args: { kind: 'text', root: 'c5', id: 'c5-new', box, text: 'Hi' } },
      { op: 'setStyle', args: { id: 'c5-new', style: { left: 500 } } },
    ]);
    const before = { 'scenes/tools.html': talk.chapters.find((c) => c.scene?.path === 'scenes/tools.html')!.scene!.text };
    const after = applyToTexts(before, e.patches);
    expect(after['scenes/tools.html']).toContain('id="c5-new" data-a data-made="app" style="position:absolute;left:500px;top:20px');
    expect(applyToTexts(after, e.inverse)).toEqual(before);
  });
});

describe('setBuilds', () => {
  const talk = loadTalk(FIXTURE);
  const check = (builds: unknown) => editParamCheckers['talk.edit']({ op: 'setBuilds', args: { ref: 'tools.d4c', builds } });

  it('checks each step at the params checker, and null passes', () => {
    expect(check(null)).toEqual([]);
    expect(check([{ sel: '#a', preset: 'rise', t: 0, extra: 1 }])).toEqual([]);
    expect(check([{ sel: '#a', effect: 'in', t: -1 }])).toHaveLength(1);
    expect(check([{ sel: '#a', effect: 'in', preset: 'rise', t: 0 }])).toHaveLength(1);
    expect(check([{ sel: 3, effect: 'in', t: 0 }])).toHaveLength(1);
    expect(check({ sel: '#a', effect: 'in', t: 0 })).toHaveLength(1);
  });

  it('accepts a with or after step without t, but a beat step still needs it', () => {
    expect(check([{ sel: '#a', effect: 'in', t: 0 }, { sel: '#b', effect: 'in', start: 'with' }, { sel: '#c', preset: 'fly-in', start: 'after' }])).toEqual([]);
    expect(check([{ sel: '#a', effect: 'in' }])).toHaveLength(1);
    expect(check([{ sel: '#a', effect: 'in', start: 'beat' }])).toHaveLength(1);
    expect(check([{ sel: '#a', effect: 'in', start: 'with', t: '1' }])).toHaveLength(1);
  });

  it('refuses a non-finite number anywhere in a step, which emit would write as null', () => {
    const parsed = (json: string) => check(JSON.parse(json));
    expect(parsed('[{"sel":"#a","effect":"in","t":0,"x":1e999}]')).toHaveLength(1);
    expect(parsed('[{"sel":"#a","preset":"rise","t":0,"params":{"d":[1,-1e999]}}]')).toHaveLength(1);
    expect(parsed('[{"sel":"#a","preset":"rise","t":0,"params":{"d":[1,2]}}]')).toEqual([]);
  });

  it('a batch inserts an element and builds it with a preset step; the talk reloads and one revert restores it', () => {
    const before = { 'talk.json': talk.spineFile!.text, 'scenes/tools.html': talk.chapters.find((c) => c.scene?.path === 'scenes/tools.html')!.scene!.text };
    const e = foldEdits(talk, [
      { op: 'insertElement', args: { kind: 'box', root: 'c5', id: 'c5-built', box: { x: 10, y: 20, w: 30, h: 40 } } },
      { op: 'setBuilds', args: { ref: 'tools.d4c', builds: [{ sel: '#c5-built', preset: 'rise', t: 1 }] } },
    ]);
    const after = applyToTexts(before, e.patches);
    expect(after['scenes/tools.html']).toContain('id="c5-built"');
    const { spine } = parseSpine(JSON.parse(after['talk.json']!));
    expect(spine?.chapters.find((c) => c.id === 'tools')?.beats.find((b) => b.id === 'd4c')?.builds).toEqual([{ sel: '#c5-built', preset: 'rise', t: 1 }]);
    expect(applyToTexts(after, e.inverse)).toEqual(before);
  });
});

describe('setPreset', () => {
  const talk = loadTalk(FIXTURE);
  const check = (args: unknown) => editParamCheckers['talk.edit']({ op: 'setPreset', args });
  const preset = (id: string, to = 1) =>
    ({ format: 'sage-preset/1', id, name: id, category: 'entrance', dur: 0.5, calls: [{ fn: 'anim', dur: 0.5, kf: [{ opacity: 0 }, { opacity: to }] }] });
  const before = () => ({ 'talk.json': talk.spineFile!.text });
  const presetsOf = (t: Record<string, string>) => JSON.parse(t['talk.json']!).presets as Record<string, unknown> | undefined;
  const withSpine = (t: Record<string, string>) => ({ ...talk, spineFile: { ...talk.spineFile!, text: t['talk.json']! } });

  it('checks id and preset at the params checker; null removes', () => {
    expect(check({ id: 'fly', preset: null })).toEqual([]);
    expect(check({ id: 'fly', preset: preset('fly') })).toEqual([]);
    expect(check({ id: 3, preset: null })).toHaveLength(1);
    expect(check({ id: 'fly', preset: [1] })).toHaveLength(1);
    expect(check({ id: 'fly' })).toHaveLength(1);
  });

  it('refuses an over-deep preset as a params problem instead of overflowing the stack', () => {
    const deep = JSON.parse(`{"params":${'['.repeat(200_000)}0${']'.repeat(200_000)}}`);
    expect(check({ id: 'fly', preset: deep })).toHaveLength(1);
    expect(editParamCheckers['talk.edit']({ op: 'batch', args: { ops: [{ op: 'setPreset', args: { id: 'fly', preset: deep } }] } })).not.toEqual([]);
  });

  it('add, replace and remove each revert byte for byte', () => {
    const add = computeEdit(talk, { op: 'setPreset', args: { id: 'fly', preset: preset('fly') } });
    const added = applyToTexts(before(), add.patches);
    expect(presetsOf(added)).toEqual({ fly: preset('fly') });
    expect(applyToTexts(added, add.inverse)).toEqual(before());
    const next = withSpine(added);
    for (const doc of [preset('fly', 0.5), null]) {
      const e = computeEdit(next, { op: 'setPreset', args: { id: 'fly', preset: doc } });
      const out = applyToTexts(added, e.patches);
      expect(presetsOf(out)).toEqual(doc ? { fly: doc } : undefined);
      expect(applyToTexts(out, e.inverse)).toEqual(added);
    }
  });

  it('refuses an invalid preset as an edit failure', () => {
    expect(() => computeEdit(talk, { op: 'setPreset', args: { id: 'fly', preset: { ...preset('fly'), code: 'x()' } } })).toThrow(RpcError);
  });

  it('a batch adds a preset and builds a step with it; one revert restores talk.json', () => {
    const e = foldEdits(talk, [
      { op: 'setPreset', args: { id: 'fly', preset: preset('fly') } },
      { op: 'setBuilds', args: { ref: 'tools.d4c', builds: [{ sel: '#c5', preset: 'fly', t: 1 }] } },
    ]);
    const after = applyToTexts(before(), e.patches);
    expect(presetsOf(after)).toEqual({ fly: preset('fly') });
    const { spine } = parseSpine(JSON.parse(after['talk.json']!));
    expect(spine?.chapters.find((c) => c.id === 'tools')?.beats.find((b) => b.id === 'd4c')?.builds).toEqual([{ sel: '#c5', preset: 'fly', t: 1 }]);
    expect(applyToTexts(after, e.inverse)).toEqual(before());
  });
});

describe('pasteElement', () => {
  let t: ReturnType<typeof tempTalk>;
  beforeAll(() => { t = tempTalk(); });
  afterAll(() => t.cleanup());
  const paste = (id: string, html: string): EditParams => ({ op: 'pasteElement', args: { id, root: 'c5', html, dx: 20, dy: 20, made: 'claude' } });

  it('pastes into the scene holding the root, and the inverse restores every byte', () => {
    const before = SOURCES(t.root);
    const r = applyEdit(t.root, null, paste('pz', '<div id="card" style="position:absolute;left:100px;top:50px"><p id="t">Hi</p></div>'));
    expect(r.changed).toEqual(['scenes/tools.html']);
    const text = fs.readFileSync(path.join(t.root, 'scenes/tools.html'), 'utf8');
    expect(text).toContain('<p id="pz-t">Hi</p>');
    expect(text).toMatch(/id="pz"[^>]*data-made="claude"/);
    applyInverse(t.root, null, r.inverse);
    expect(SOURCES(t.root)).toEqual(before);
  });

  const fails = (p: EditParams, code: string) => expect(() => computeEdit(loadTalk(t.root), p)).toThrow(
    expect.objectContaining({ code: ErrorCode.EditFailed, data: { code } }),
  );

  it('refuses a new or remapped descendant id taken in another scene as duplicate-id, as insertElement does', () => {
    fails(paste('c1', '<div><span id="eye">x</span></div>'), 'duplicate-id');
    fails(paste('c5-eye', '<div></div>'), 'duplicate-id');
  });

  it('refuses a root in the layers file as layers-root, as insertElement does', () => {
    fails({ op: 'pasteElement', args: { id: 'w-new', root: 'whtml', html: '<div></div>', dx: 0, dy: 0 } }, 'layers-root');
  });

  it('reports unsafe-html, not duplicate-id, for a fragment that is unsafe or many-rooted and also collides', () => {
    const fails = (html: string) => () => computeEdit(loadTalk(t.root), paste('c1', html));
    const unsafe = expect.objectContaining({ code: ErrorCode.EditFailed, data: { code: 'unsafe-html' } });
    expect(fails('<div><iframe id="eye" srcdoc="x"></iframe></div>')).toThrow(unsafe);
    expect(fails('<div></div><span id="eye">x</span>')).toThrow(unsafe);
  });

  it('reports unsafe html as EditFailed with data.code unsafe-html', () => {
    expect(() => applyEdit(t.root, null, paste('pz', '<iframe srcdoc="x"></iframe>'))).toThrow(
      expect.objectContaining({ code: ErrorCode.EditFailed, data: { code: 'unsafe-html' } }),
    );
  });
});

describe('talk.revert rebases across logged Claude edits', () => {
  let t: ReturnType<typeof tempTalk>;
  let s: Session;
  const changed: ChangedParams[] = [];
  const built: BuiltParams[] = [];
  const spine = () => path.join(t.root, 'talk.json');
  const read = () => fs.readFileSync(spine(), 'utf8');
  let original = '';
  beforeAll(async () => {
    t = tempTalk();
    original = read();
    s = new Session({ changed: (p) => changed.push(p), built: (p) => built.push(p) }, sageCore, () => {}, 60);
    await s.open({ path: t.root });
    await new Promise((r) => setTimeout(r, 300)); // FSEvents tail of the copy
  }, 60_000);
  afterAll(async () => { await s.close(); t.cleanup(); });

  /** One Claude turn that writes `text` to talk.json, logged like a Write tool call. */
  const claudeWrites = async (text: string) => {
    s.turnBegin(1);
    s.claudeWillWrite('talk.json');
    fs.writeFileSync(spine(), text);
    s.expectWrite('talk.json', text, 'claude', 'post');
    await s.turnEnd();
  };
  /** Sets a hold, then runs `between`, starting from the original talk.json each time. */
  const holdThen = async (between: (afterHold: string) => Promise<void> | void) => {
    fs.writeFileSync(spine(), original);
    await quiet([changed, built]);
    const r = await s.edit({ op: 'setHold', args: { ref: 'line.title', hold: 5.5 } });
    await between(read());
    return r;
  };
  const conflict = { code: ErrorCode.EditConflict, data: { files: ['talk.json'] } };

  it('undoes a hold across a disjoint Claude edit, byte for byte', async () => {
    const r = await holdThen((text) => claudeWrites(text.replace('"ISSTA 2026"', '"ISSTA 2026 (Vienna)"')));
    const back = await s.revert(r.inverse);
    expect(read()).toBe(original.replace('"ISSTA 2026"', '"ISSTA 2026 (Vienna)"'));
    expect(back.changed).toEqual(['talk.json']);
    expect(back.inverse.digests['talk.json']).toBe(sha256(read()));
  }, 30_000);

  it('refuses when Claude overlapped the undone bytes', async () => {
    const r = await holdThen((text) => claudeWrites(text.replace('"hold": 5.5', '"hold": 6')));
    const now = read();
    const last = s.writeLog('talk.json').at(-1);
    expect(last?.from).toBe(r.inverse.digests['talk.json']);
    expect(last?.to).toBe(sha256(now));
    await expect(s.revert(r.inverse)).rejects.toMatchObject(conflict);
    expect(read()).toBe(now);
  }, 30_000);

  it('refuses an unlogged (external) edit as before', async () => {
    const r = await holdThen((text) => fs.writeFileSync(spine(), text.replace('"ISSTA 2026"', '"ISSTA 2027"')));
    await expect(s.revert(r.inverse)).rejects.toMatchObject(conflict);
  }, 30_000);

  it('refuses when the chain is broken by a later external edit', async () => {
    const r = await holdThen(async (text) => {
      const claude = text.replace('"ISSTA 2026"', '"ISSTA 2026 (Vienna)"');
      await claudeWrites(claude);
      fs.writeFileSync(spine(), claude.replace('"stage"', '"stage" '));
    });
    expect(s.writeLog('talk.json').at(-1)?.from).toBe(r.inverse.digests['talk.json']);
    await expect(s.revert(r.inverse)).rejects.toMatchObject(conflict);
  }, 30_000);
});
