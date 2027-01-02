// talk.edit / talk.revert on a temp copy of fixtures/issta26, through Session with the real
// core and the real watcher: every op writes, rebuilds and is labelled 'app'; every inverse
// restores the files byte for byte; a stale inverse is refused.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadTalk, sceneElements } from '@sage/core';
import { applyEdit, applyInverse, computeEdit, sha256, takenIds } from '../src/edit.ts';
import { ErrorCode, editResultCheckers, type BuiltParams, type ChangedParams, type EditParams, type EditResult } from '../src/protocol.ts';
import { sageCore } from '../src/sage-core.ts';
import { Session } from '../src/session.ts';
import { FIXTURE, eventually, quiet, tempTalk } from './helpers.ts';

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

  const cases: { name: string; p: EditParams; check: (r: EditResult, root: string) => void }[] = [
    { name: 'setText', p: { op: 'setText', args: { id: 't-g', html: 'How far <b>are</b> we?' } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'scenes/line.html'), 'utf8')).toContain('>How far <b>are</b> we?</h1>') },
    { name: 'setStyle', p: { op: 'setStyle', args: { id: 'c1-bench', style: { top: 870, height: 150, fontSize: 30 } } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'scenes/line.html'), 'utf8')).toContain('style="position:absolute;left:120px;top:870px;width:1500px;height:150px;font-size:30px"') },
    { name: 'setStyle (text)', p: { op: 'setStyle', args: { id: 't-g', style: { color: '#ff2d78', textAlign: 'center', fontWeight: 700, fontStyle: 'italic', textDecoration: 'underline', fontFamily: '"Inter Tight", sans-serif' } } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'scenes/line.html'), 'utf8')).toContain('style="margin-top:8px;font-size:104px;color:#ff2d78;text-align:center;font-weight:700;font-style:italic;text-decoration:underline;font-family:&quot;Inter Tight&quot;, sans-serif"') },
    { name: 'setText (an element without an id)', p: { op: 'setText', args: { id: 'c1-bench>p.sub:1', html: 'Unit tests set the bar.' } },
      check: (_r, root) => { expect(fs.readFileSync(path.join(root, 'scenes/line.html'), 'utf8')).toContain('<p id="c1-bench-sub" class="sub" style="margin-top:10px;font-size:34px">Unit tests set the bar.</p>'); } },
    { name: 'setAttr', p: { op: 'setAttr', args: { id: 'c1-eye', name: 'title', value: 'APR' } },
      check: (_r, root) => expect(fs.readFileSync(path.join(root, 'scenes/line.html'), 'utf8')).toContain('id="c1-eye" data-a style="position:absolute;left:120px;top:110px" title="APR"') },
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
    { name: 'setBeat', p: { op: 'setBeat', args: { ref: 'line.title', props: { label: 'Opening', backup: true } } },
      check: (r) => expect(r.holds?.[0]).toMatchObject({ label: 'Opening', backup: true }) },
    { name: 'setChapter', p: { op: 'setChapter', args: { chapter: 'line', props: { label: 'The line (renamed)', dark: true } } },
      check: (_r, root) => expect(JSON.parse(fs.readFileSync(path.join(root, 'talk.json'), 'utf8')).chapters[0]).toMatchObject({ label: 'The line (renamed)', dark: true }) },
    { name: 'groupElements', p: { op: 'groupElements', args: { ids: ['c1-eye', 'c1-ui'], id: 'c1-pair', box: GROUP_BOX, children: { 'c1-eye': { left: 0, top: 0 }, 'c1-ui': { left: 0, top: 126 } } } },
      check: (_r, root) => {
        const text = fs.readFileSync(path.join(root, 'scenes/line.html'), 'utf8');
        expect(text).toContain('<div id="c1-pair" class="x-group" data-made="app" style="position:absolute;left:120px;top:110px;width:960px;height:300px">');
        expect(text).toContain('id="c1-ui" style="position:absolute;left:0px;top:126px;width:960px"');
      } },
  ];

  it.each(cases)('$name: writes as the app, rebuilds, and the inverse restores every byte', async ({ p, check }) => {
    await quiet([changed, built]); // nothing from an earlier case may still be in flight
    const before = SOURCES(t.root);
    const nChanged = changed.length, nBuilt = built.length;
    const r = await s.edit(p);
    expect(editResultCheckers['talk.edit'](r)).toEqual([]);
    if (p.op === 'stretchBeat') expect(r.stretch?.stretched).toBeGreaterThan(3);
    expect(r.assigned).toBe(p.op === 'setText' && p.args.id.includes('>') ? 'c1-bench-sub' : undefined); // only the edit names it, not a redo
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
    const group = (args: Partial<Extract<EditParams, { op: 'groupElements' }>['args']>): EditParams =>
      ({ op: 'groupElements', args: { ids: ['c1-eye'], id: 'c1-g', box: GROUP_BOX, children: { 'c1-eye': { left: 0, top: 0 } }, ...args } });
    await expect(s.edit(group({ box: { ...GROUP_BOX, width: -1 } }))).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'bad-box' } });
    await expect(s.edit(group({ made: 'user' as 'app' }))).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'bad-made' } });
    await expect(s.edit(group({ id: 'c1-ui' }))).rejects.toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'id-taken' } });
  });

  it('refuses inverses that reach outside the talk or lack digests', () => {
    expect(() => applyInverse(t.root, null, { patches: [{ file: '../x.html', range: [0, 0], newText: 'x' }], digests: { '../x.html': 'a'.repeat(64) } })).toThrow(/not a source file/);
    expect(() => applyInverse(t.root, null, { patches: [{ file: 'build/index.html', range: [0, 0], newText: 'x' }], digests: { 'build/index.html': 'a'.repeat(64) } })).toThrow(/not a source file/);
    expect(() => applyInverse(t.root, null, { patches: [{ file: 'talk.json', range: [0, 0], newText: 'x' }], digests: {} })).toThrow(/no digest/);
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

  it('passes the guard when the spine names the scene by a path that is not normalized', () => {
    const t = tempTalk();
    try {
      const spine = path.join(t.root, 'talk.json');
      fs.writeFileSync(spine, fs.readFileSync(spine, 'utf8').replace('"scene": "scenes/dfb.html"', '"scene": "./scenes/dfb.html"'));
      expect(computeEdit(loadTalk(t.root), NEEDS).patches[0]?.file).toBe('./scenes/dfb.html');
    } finally { t.cleanup(); }
  });

  it('refuses a wrapper the motion selects, when grouping and when ungrouping', () => {
    const selectsNeeds = (js: string) => js.replace("B.in('#bugchip',", "B.in('#needs', 2.0, { dur: 0.5 });\n  B.in('#bugchip',");
    const refused = expect.objectContaining({ code: ErrorCode.EditFailed, data: expect.objectContaining({ code: 'wrapper-referenced' }) });
    const t = copyWith(selectsNeeds);
    try { expect(() => applyEdit(t.root, null, NEEDS, 'claude')).toThrow(refused); } finally { t.cleanup(); }
    const u = tempTalk();
    try {
      applyEdit(u.root, null, NEEDS);
      const js = path.join(u.root, 'beats/dfb.js');
      fs.writeFileSync(js, selectsNeeds(fs.readFileSync(js, 'utf8')));
      const ungroup: EditParams = { op: 'ungroupElement', args: { id: 'needs', children: { need1: { left: 420, top: 300 }, need2: { left: 1180, top: 300 } } } };
      expect(() => applyEdit(u.root, null, ungroup, 'claude')).toThrow(refused);
    } finally { u.cleanup(); }
  });
});
