import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lastEnds, recordTalk } from '../src/record.ts';
import { layout } from '../src/layout.ts';
import { loadTalk } from '../src/load.ts';
import { ISSTA, mini, oneChapter, spineOf } from './helpers.ts';

const SCENE = `<div class="scene"><h1 id="h" data-a><span class="w">a</span><span class="w">b</span><span class="w">c</span></h1>
<p class="row">1</p><p class="row">2</p><p class="row">3</p><svg><path id="p" d="M0 0"/></svg><b id="n">0</b></div>`;
const end = (body: string, scene = SCENE) => recordTalk(oneChapter([['x', body]], scene)).beats.get('c.x')!.lastEnd;

describe('recorder end-time rules (talk-layout.js instrument)', () => {
  it('anim: t + stagger·(n−1) + dur, using the element count', () => {
    expect(end(`B.anim('.row', 1, 0.5, [{opacity:1}], { stagger: 0.25 });`)).toBe(2);
  });
  it('in/out defaults: dur 1 and 0.6', () => {
    expect(end(`B.in('#h', 0.5);`)).toBe(1.5);
    expect(end(`B.out('.row', 0, { stagger: 0.1 });`)).toBe(0.8);
  });
  it('words: show(sel) plus in(sel .w) with stagger 0.09 and dur 0.9', () => {
    expect(end(`B.words('#h', 0.6);`)).toBe(1.68);
  });
  it('show/hide: 0.01; draw/count/type/tween: t + dur; set: t', () => {
    expect(end(`B.show('#h', 2);`)).toBe(2.01);
    expect(end(`B.draw('#p', 1, 2, 0, 1);`)).toBe(3);
    expect(end(`B.count('#n', 1, 1.5, 10);`)).toBe(2.5);
    expect(end(`B.type('#n', 0.5, 1);`)).toBe(1.5);
    expect(end(`B.tween(0.2, 0.3, () => {});`)).toBe(0.5);
    expect(end(`B.set('#n', 4, { text: 'x' });`)).toBe(4);
  });
  it('a selector matching nothing adds no end time (but is recorded with n = 0)', () => {
    const r = recordTalk(oneChapter([['x', `B.in('#nope', 3);`]], SCENE));
    expect(r.beats.get('c.x')).toMatchObject({ lastEnd: 0, calls: [{ method: 'in', n: 0, sel: '#nope' }] });
  });
  it('B.T registers at absolute times; B.at is the beat start; both are noted as escapes', () => {
    const r = recordTalk(oneChapter([['x', ''], ['y', `B.T.in('#h', B.at + 1);`]], SCENE));
    const y = r.beats.get('c.y')!;
    expect(y.start).toBe(5);
    expect(y.lastEnd).toBe(2);
    expect(y.escapes.map((e) => e.what)).toEqual(['B.T', 'B.at']);
  });
  it('records call locations in the motion file and through lib helpers', () => {
    const lib = { 'lib/h.js': `Talk.lib.h = { pop: (B, t) => {\n  B.in('#h', t);\n} };\n` };
    const r = recordTalk(oneChapter([['x', `  B.lib.h.pop(B, 1);`]], SCENE, { lib }));
    const c = r.beats.get('c.x')!.calls[0]!;
    expect(c.loc).toMatchObject({ file: 'lib/h.js', line: 2 });
    expect(c.beatLoc).toMatchObject({ file: 'beats/c.js', line: 2 });
  });
  it('lib scripts may generate DOM that beats then animate', () => {
    const lib = { 'lib/g.js': `const s = document.querySelector('.scene'); for (let i = 0; i < 4; i++) { const d = document.createElement('div'); d.className = 'gen'; s.appendChild(d); }` };
    const r = recordTalk(oneChapter([['x', `B.in('.gen', 0, { stagger: 0.5 });`]], SCENE, { lib }));
    expect(r.beats.get('c.x')!.lastEnd).toBe(2.5);
  });
  it('a script that cannot run headless is a diagnostic, not a crash', () => {
    const lib = { 'lib/bad.js': `document.getElementById('missing').appendChild(null);` };
    const r = recordTalk(oneChapter([['x', `B.in('#h', 0); undefinedHelper();`]], SCENE, { lib }));
    expect(r.diagnostics.map((d) => d.code)).toEqual(['record-script-failed', 'record-beat-failed']);
    expect(r.beats.get('c.x')!.lastEnd).toBe(1);
  });
  it('feeds the pure layout the same lastEnds it walked with', () => {
    const t = oneChapter([['x', `B.in('#h', 1);`, { hold: undefined }], ['y', `B.in('#h', 0.2);`]], SCENE);
    const r = recordTalk(t);
    expect(layout(t.spine!, lastEnds(r))).toEqual(r.layout);
    expect(r.layout.beats[0]!.hold).toBe(3); // lastEnd 2.0 + default holdPad 1.0
  });
});

describe('Talk.lib usage (for the public cut)', () => {
  it('records what each lib defines and reads at load, and what each beat reads', () => {
    const t = oneChapter([['x', "B.lib.b.go(B, '#h', 0);"], ['y', '']], SCENE, { lib: {
      'lib/a.js': 'Talk.lib.a = { enter: (B, s, t) => B.in(s, t) };',
      'lib/b.js': 'const A = Talk.lib.a; Talk.lib.b = { go: (B, s, t) => A.enter(B, s, t) }; Talk.lib.nope;',
      'lib/c.js': 'Talk.ready(() => {});',
    } });
    const r = recordTalk(t);
    expect(Object.fromEntries(r.lib.defines)).toEqual({ 'lib/a.js': ['a'], 'lib/b.js': ['b'], 'lib/c.js': [] });
    expect(Object.fromEntries([...r.lib.loadUses].map(([k, v]) => [k, [...v]]))).toEqual({ 'lib/a.js': [], 'lib/b.js': ['a'], 'lib/c.js': [] });
    expect(Object.fromEntries([...r.lib.beatUses].map(([k, v]) => [k, [...v]]))).toEqual({ 'c.x': ['b'], 'c.y': [] });
    expect(r.beats.get('c.x')!.lastEnd).toBe(1);
  });
});

describe('motionFrames (every motion-file frame of a call, innermost first)', () => {
  it('a direct call has one frame in its beats file', () => {
    const r = recordTalk(oneChapter([['x', `  B.in('#h', 1);`]], SCENE));
    const c = r.beats.get('c.x')!.calls[0]!;
    expect(c.motionFrames).toEqual([{ file: 'beats/c.js', line: 2, col: 7 }]);
  });
  it('a helper call lists the helper frame first, then the beat frame', () => {
    const t = oneChapter([['x', `  pop(B, 1);`]], SCENE);
    const motion = t.chapters[0]!.motion!;
    const helper = `function pop(B, t) {\n  B.in('#h', t);\n}\n`;
    const withHelper = { ...t, chapters: [{ ...t.chapters[0]!, motion: { ...motion, text: helper + motion.text } }] };
    const c = recordTalk(withHelper).beats.get('c.x')!.calls[0]!;
    expect(c.motionFrames!.map((f) => [f.file, f.line])).toEqual([['beats/c.js', 2], ['beats/c.js', 5]]);
    expect(c.beatLoc).toEqual(c.motionFrames![0]);
  });
  it('skips lib frames: a lib helper call has only the beat frame', () => {
    const lib = { 'lib/h.js': `Talk.lib.h = { pop: (B, t) => {\n  B.in('#h', t);\n} };\n` };
    const c = recordTalk(oneChapter([['x', `  B.lib.h.pop(B, 1);`]], SCENE, { lib })).beats.get('c.x')!.calls[0]!;
    expect(c.motionFrames!.map((f) => [f.file, f.line])).toEqual([['beats/c.js', 2]]);
  });
  it('issta26 layout golden unchanged, and every call has a motion frame', () => {
    const golden = path.join(path.dirname(fileURLToPath(import.meta.url)), 'golden/issta26-layout.json');
    const r = recordTalk(loadTalk(ISSTA));
    expect(JSON.parse(JSON.stringify(r.layout))).toEqual(JSON.parse(fs.readFileSync(golden, 'utf8')));
    const calls = [...r.beats.values()].flatMap((b) => b.calls);
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) expect(c.motionFrames![0]).toEqual(c.beatLoc);
  });
});

describe('build steps (origin build)', () => {
  const PRESETS = {
    rise: { format: 'sage-preset/1', id: 'rise', name: 'Rise', category: 'entrance', dur: 0.5, params: {},
      calls: [{ fn: 'anim', dur: 'dur', kf: [{ opacity: 0 }, { opacity: 1 }] }, { fn: 'anim', sub: ' .w', at: 0.1, dur: 0.2, stagger: 0.1, kf: [{ opacity: 0 }, { opacity: 1 }] }] },
    words: { format: 'sage-preset/1', id: 'words', name: 'Words', category: 'entrance', dur: 0.5, params: {},
      calls: [{ fn: 'anim', dur: 'dur', kf: [{ opacity: 0 }, { opacity: 1 }] }, { fn: 'anim', sub: ' .w', dur: 0.5, stagger: 0.5, kf: [{ opacity: 0 }, { opacity: 1 }] }] },
    tw: { format: 'sage-preset/1', id: 'tw', name: 'Typewriter', category: 'emphasis', dur: 1, params: {}, calls: [{ fn: 'type', dur: 'dur', kf: [{ type: 0 }, { type: 1 }] }] },
    trace: { format: 'sage-preset/1', id: 'trace', name: 'Trace', category: 'emphasis', dur: 1, params: {}, calls: [{ fn: 'draw', dur: 'dur', kf: [{ draw: 0 }, { draw: 1 }] }] },
  };
  const talkWith = (builds: unknown[], body = '', hold?: number) => mini(spineOf(
    [{ id: 'c', scene: 'scenes/c.html', motion: 'beats/c.js', beats: [{ id: 'x', hold: 5 }, { id: 'y', ...(hold !== undefined ? { hold } : {}), builds } as never] }],
    { presets: PRESETS },
  ), { 'scenes/c.html': SCENE, 'beats/c.js': body ? `Talk.beat('c.y', (B) => {\n${body}\n});\n` : '' });

  it('a builds-only beat is recorded with its calls tagged', () => {
    const r = recordTalk(talkWith([{ sel: '#h', effect: 'in', t: 0.2 }, { sel: '#p', preset: 'trace', start: 'after' }]));
    const y = r.beats.get('c.y')!;
    expect(y).toMatchObject({ registered: false, builds: 2, lastEnd: 2.2 });
    expect(y.calls).toMatchObject([
      { method: 'in', kind: 'entrance', sel: '#h', start: 5.2, end: 6.2, n: 1, origin: 'build', build: 0 },
      { method: 'preset:trace', kind: 'anim', sel: '#p', start: 6.2, end: 7.2, n: 1, origin: 'build', build: 1 },
    ]);
    expect(r.beats.get('c.x')).toMatchObject({ builds: 0 });
  });

  it('an entrance preset is kind entrance, with its sub selector and stagger', () => {
    const r = recordTalk(talkWith([{ sel: '#h', preset: 'rise', t: 1 }]));
    expect(r.beats.get('c.y')!.calls).toMatchObject([
      { method: 'preset:rise', kind: 'entrance', sel: '#h', start: 6, end: 6.5, n: 1, origin: 'build', build: 0 },
      { method: 'preset:rise', kind: 'entrance', sel: '#h .w', start: 6.1, end: 6.5, n: 3 },
    ]);
    expect(r.beats.get('c.y')!.lastEnd).toBe(1.5);
  });

  it('after chains extend the auto hold past the beat JS', () => {
    const steps = [{ sel: '#h', effect: 'in', start: 'after', dur: 0.5 }, { sel: '.row', effect: 'out', start: 'after', t: 0.25, stagger: 0.1 }];
    const t = talkWith(steps, `B.in('#n', 0.5);`);
    const r = recordTalk(t);
    const y = r.layout.beats.find((b) => b.id === 'c.y')!;
    expect(y).toMatchObject({ lastEnd: 3.05, hold: 4.05, auto: true });
    expect(r.beats.get('c.y')).toMatchObject({ registered: true, builds: 2 });
    expect(r.beats.get('c.y')!.calls.map((c) => c.origin)).toEqual([undefined, 'build', 'build']);
    expect(layout(t.spine!, lastEnds(r))).toEqual(r.layout);
  });

  it('an invalid step is skipped and keeps the index of the steps after it', () => {
    const r = recordTalk(talkWith([{ sel: '#h', effect: 'in', preset: 'rise', t: 0 }, { sel: '#h', effect: 'show', t: 1 }]));
    expect(r.beats.get('c.y')).toMatchObject({ builds: 1, lastEnd: 1.01, calls: [{ method: 'show', build: 1 }] });
  });

  it('a step with a selector that is not valid CSS is skipped with a diagnostic', () => {
    const r = recordTalk(talkWith([{ sel: '[[', effect: 'in', t: 0 }, { sel: '#h', effect: 'show', t: 1 }]));
    expect(r.beats.get('c.y')).toMatchObject({ builds: 1, lastEnd: 1.01, calls: [{ method: 'show', build: 1 }] });
    expect(r.diagnostics).toMatchObject([{ code: 'record-beat-failed', severity: 'warning', beat: 'c.y' }]);
  });

  it('an after step waits for a staggered sub selector that matches more elements than the step', () => {
    const r = recordTalk(talkWith([{ sel: '#h', preset: 'words', t: 0 }, { sel: '#p', effect: 'in', start: 'after', dur: 0.1 }]));
    const calls = r.beats.get('c.y')!.calls;
    expect(calls.find((c) => c.sel === '#h .w')).toMatchObject({ n: 3, end: 6.5 });
    expect(calls.find((c) => c.sel === '#p')).toMatchObject({ method: 'in', start: 6.5, build: 1 });
  });

  it('keeps the lowered fn, so a preset type call is visible as runtime text', () => {
    const r = recordTalk(talkWith([{ sel: '#n', preset: 'tw', t: 0 }]));
    expect(r.beats.get('c.y')!.calls).toMatchObject([{ method: 'preset:tw', fn: 'type', sel: '#n', origin: 'build' }]);
  });
});
