// One positive and one negative case per diagnostic code (PLAN 12.2), with locations.
import { describe, expect, it } from 'vitest';
import type { Diagnostic } from '../src/diagnostics.ts';
import type { LoadedTalk } from '../src/load.ts';
import { validateTalk } from '../src/validate.ts';
import { diskHost, loadTalk, loadTalkFrom } from '../src/load.ts';
import { recordTalk } from '../src/record.ts';
import { ISSTA, mini, oneChapter, spineOf } from './helpers.ts';
import fs from 'node:fs';
import path from 'node:path';

const SCENE = `<div class="scene">
  <h1 id="h" data-a>Hi</h1>
  <p id="p" data-a>x</p>
  <img id="i" src="assets/a.png" alt="">
</div>`;
const A = ['assets/a.png'];
const talk = (beats: [string, string, Record<string, unknown>?][], o: { scene?: string; lib?: Record<string, string>; assets?: string[] } = {}) => {
  const t = oneChapter(beats as never, o.scene ?? SCENE, o.lib ? { lib: o.lib } : {});
  return mini(JSON.parse(t.spineFile!.text), Object.fromEntries([...(t.lib ?? []), t.chapters[0]!.scene!, t.chapters[0]!.motion!].map((f) => [f.path, f.text])), o.assets ?? A);
};
const codes = (t: LoadedTalk) => validateTalk(t);
/** One chapter whose beat c.a has the given build steps and no beat JS. */
const built = (builds: Record<string, unknown>[]) => mini(spineOf([{ id: 'c', scene: 'scenes/c.html', beats: [{ id: 'a', hold: 2, builds } as never] }]), { 'scenes/c.html': SCENE }, A);
/** The two lines from a diagnostic's line, so a check can see the step object it points at. */
const stepLines = (t: LoadedTalk, d: Diagnostic) => t.spineFile!.text.split('\n').slice(d.line! - 1, d.line! + 1).join('\n');
/** A one-beat talk with the given presets member. */
const withPresets = (presets: Record<string, unknown>) => mini(spineOf([{ id: 'c', beats: [{ id: 'a' }] }], { presets }));
/** A minimal valid talk preset document. */
const presetDoc = (id: string) => ({ format: 'sage-preset/1', id, name: 'Mine', category: 'entrance', dur: 0.5, calls: [{ fn: 'anim', dur: 'dur', kf: [{ opacity: 0 }, { opacity: 1 }] }] });
const find = (ds: Diagnostic[], code: string) => ds.filter((d) => d.code === code);

interface Case { code: string; pos: () => LoadedTalk; neg: () => LoadedTalk; at?: Partial<Diagnostic>; lineHas?: string }
const cases: Case[] = [
  { code: 'json-syntax', pos: () => mini('{ "format": '), neg: () => talk([['a', '']]), at: { file: 'talk.json', line: 1 } },
  { code: 'file-missing', pos: () => mini(spineOf([{ id: 'c', scene: 'scenes/nope.html', beats: [{ id: 'a' }] }])), neg: () => talk([['a', '']]), at: { file: 'talk.json' } },
  { code: 'schema-invalid', pos: () => mini(spineOf([{ id: 'c', beats: [{ id: 'a', hold: 'long' as never }] }])), neg: () => talk([['a', '']]), at: { file: 'talk.json' }, lineHas: '"hold": "long"' },
  { code: 'schema-unknown-key', pos: () => mini({ ...spineOf([{ id: 'c', beats: [{ id: 'a' }] }]), colour: 1 }), neg: () => talk([['a', '']]), at: { file: 'talk.json' }, lineHas: '"colour": 1' },
  { code: 'schema-ignored', pos: () => mini({ ...spineOf([{ id: 'c', beats: [{ id: 'a' }] }]), presets: [] }), neg: () => mini({ ...spineOf([{ id: 'c', beats: [{ id: 'a' }] }]), presets: { x: {} } }), at: { file: 'talk.json' }, lineHas: '"presets": []' },
  { code: 'script-syntax', pos: () => talk([['a', 'B.in(#h, 0);']]), neg: () => talk([['a', "B.in('#h', 0);"]]), at: { file: 'beats/c.js', line: 2 } },
  { code: 'record-script-failed', pos: () => talk([['a', '']], { lib: { 'lib/x.js': "document.getElementById('none').remove();" } }), neg: () => talk([['a', '']], { lib: { 'lib/x.js': "document.getElementById('h').remove;" } }), at: { file: 'lib/x.js', line: 1 } },
  { code: 'record-beat-failed', pos: () => talk([['a', 'B.lib.missing.go(B);']]), neg: () => talk([['a', "B.in('#h', 0);"]]), at: { file: 'beats/c.js', line: 2, beat: 'c.a' } },
  { code: 'beat-registered-twice', pos: () => talk([['a', ''], ['b', "}); Talk.beat('c.a', (B) => {"]]), neg: () => talk([['a', ''], ['b', '']]) },
  { code: 'duplicate-chapter-id', pos: () => mini(spineOf([{ id: 'c', beats: [{ id: 'a' }] }, { id: 'c', beats: [{ id: 'b' }] }])), neg: () => mini(spineOf([{ id: 'c', beats: [{ id: 'a' }] }, { id: 'd', beats: [{ id: 'b' }] }])), at: { file: 'talk.json' } },
  { code: 'duplicate-beat-id', pos: () => talk([['a', ''], ['a', '']]), neg: () => talk([['a', ''], ['b', '']]), at: { file: 'talk.json', beat: 'c.a' } },
  { code: 'duplicate-element-id', pos: () => talk([['a', '']], { scene: SCENE.replace('id="p"', 'id="h"') }), neg: () => talk([['a', '']]), at: { file: 'scenes/c.html', line: 3, col: 6 } },
  { code: 'selector-no-match', pos: () => talk([['a', "B.in('#nope', 0);"]]), neg: () => talk([['a', "B.in('#h', 0);"]]), at: { file: 'beats/c.js', line: 2, beat: 'c.a' } },
  { code: 'asset-missing', pos: () => talk([['a', '']], { assets: [] }), neg: () => talk([['a', '']]), at: { file: 'scenes/c.html', line: 4 } },
  { code: 'asset-not-in-build', pos: () => talk([['a', '']], { scene: SCENE.replace('assets/a.png', 'img/a.png'), assets: ['img/a.png'] }), neg: () => talk([['a', '']]), at: { file: 'scenes/c.html', line: 4 } },
  { code: 'notes-missing', pos: () => talk([['a', '', { notes: '' }]]), neg: () => talk([['a', '']]), at: { file: 'talk.json', beat: 'c.a' } },
  { code: 'hold-before-motion-end', pos: () => talk([['a', "B.in('#h', 0, { dur: 2 });", { hold: 1.5 }]]), neg: () => talk([['a', "B.in('#h', 0, { dur: 2 });", { hold: 2 }]]), at: { file: 'talk.json', beat: 'c.a' } },
  { code: 'ghost-entrance', pos: () => talk([['a', "B.in('#h', 0);"], ['b', "B.in('#p', -0.5);"]]), neg: () => talk([['a', "B.in('#h', 0);"], ['b', "B.in('#p', 0);"]]), at: { file: 'beats/c.js', line: 6, beat: 'c.b' } },
  { code: 'first-owner-opacity', pos: () => talk([['a', "B.anim('#p', 0, 0.5, [{ opacity: 0.5 }]);"], ['b', "B.in('#p', 0);"]]), neg: () => talk([['a', "B.in('#p', 0);"], ['b', "B.anim('#p', 0, 0.5, [{ opacity: 0.5 }]);"]]), at: { file: 'beats/c.js', line: 2, beat: 'c.a' } },
  { code: 'escape-hatch', pos: () => talk([['a', "B.T.in('#h', B.at + 1);"]]), neg: () => talk([['a', "B.in('#h', 1);"]]), at: { file: 'beats/c.js', line: 2 } },
  { code: 'beat-no-motion', pos: () => mini(spineOf([{ id: 'c', beats: [{ id: 'a', hold: 1 }] }])), neg: () => talk([['a', '']]), at: { file: 'talk.json', beat: 'c.a' } },
  { code: 'build-step-invalid', pos: () => built([{ sel: '#h', effect: 'zoom', t: 0 }]), neg: () => built([{ sel: '#h', effect: 'in', t: 0 }]), at: { file: 'talk.json', beat: 'c.a' } },
  { code: 'build-step-unknown-key', pos: () => built([{ sel: '#h', effect: 'in', t: 0, colour: 1 }]), neg: () => built([{ sel: '#h', effect: 'in', t: 0, x: 4 }]), at: { file: 'talk.json', beat: 'c.a', severity: 'warning' } },
  { code: 'preset-invalid', pos: () => withPresets({ bad: { format: 'sage-preset/1', id: 'bad' } }), neg: () => withPresets({ mine: presetDoc('mine') }), at: { file: 'talk.json', severity: 'error' }, lineHas: '"bad": {' },
  { code: 'preset-shadows-builtin', pos: () => withPresets({ fade: presetDoc('fade') }), neg: () => withPresets({ mine: presetDoc('mine') }), at: { file: 'talk.json', severity: 'info' }, lineHas: '"fade": {' },
  { code: 'preset-unknown', pos: () => built([{ sel: '#h', preset: 'fdae', t: 0 }]), neg: () => built([{ sel: '#h', preset: 'fade', t: 0 }]), at: { file: 'talk.json', beat: 'c.a', severity: 'error' } },
  { code: 'preset-param-invalid', pos: () => built([{ sel: '#h', preset: 'rise', params: { colour: 1 }, t: 0 }]), neg: () => built([{ sel: '#h', preset: 'rise', params: { distance: 10 }, t: 0 }]), at: { file: 'talk.json', beat: 'c.a' } },
  { code: 'beat-not-in-spine', pos: () => talk([['a', "}); Talk.beat('c.zz', (B) => {"]]), neg: () => talk([['a', '']]) },
];

describe('validate: one positive and one negative per code', () => {
  for (const c of cases) {
    it(`${c.code}: reported`, () => {
      const ds = find(codes(c.pos()), c.code);
      expect(ds.length, JSON.stringify(codes(c.pos()))).toBeGreaterThan(0);
      if (c.at) expect(ds[0]).toMatchObject(c.at);
      if (c.lineHas) expect(c.pos().spineFile!.text.split('\n')[ds[0]!.line! - 1]).toContain(c.lineHas);
    });
    it(`${c.code}: not reported`, () => {
      expect(find(codes(c.neg()), c.code)).toEqual([]);
    });
  }

  it('a clean talk has no diagnostics at all', () => {
    expect(codes(talk([['a', "B.in('#h', 0);"], ['b', "B.words('#p', 0.2); B.set('#p', 1, { text: 'y' });"]], { scene: SCENE.replace('>x<', '><span class="w">x</span><') }))).toEqual([]);
  });

  it('severities follow the spec: ghost is an error, hold-before-motion-end a warning, escape-hatch info', () => {
    const sev = (c: string) => find(codes(cases.find((x) => x.code === c)!.pos()), c)[0]!.severity;
    expect([sev('ghost-entrance'), sev('hold-before-motion-end'), sev('escape-hatch'), sev('first-owner-opacity')]).toEqual(['error', 'warning', 'info', 'warning']);
  });

  it('first-owner check follows registration order after a reorder', () => {
    // same two beats, swapped: only the order where the one-keyframe anim comes first warns
    const ab = talk([['a', "B.in('#p', 0);"], ['b', "B.anim('#p', 0, 0.5, [{ opacity: 0.5 }]);"]]);
    const ba = talk([['b', "B.anim('#p', 0, 0.5, [{ opacity: 0.5 }]);"], ['a', "B.in('#p', 0);"]]);
    expect(find(codes(ab), 'first-owner-opacity')).toEqual([]);
    expect(find(codes(ba), 'first-owner-opacity')).toHaveLength(1);
  });

  it('reports an unmatched build selector once per step, at the step in talk.json', () => {
    const nope = [{ sel: '#nope', effect: 'in', t: 0 }];
    const t = mini(spineOf([{ id: 'c', scene: 'scenes/c.html', beats: [{ id: 'y', hold: 1, builds: nope }, { id: 'z', hold: 1, builds: nope }] as never }]),
      { 'scenes/c.html': SCENE }, A);
    const ds = find(codes(t), 'selector-no-match');
    expect(ds).toMatchObject([{ beat: 'c.y', file: 'talk.json' }, { beat: 'c.z', file: 'talk.json' }]);
    // each points at its own step object, whose first member is the selector
    for (const d of ds) expect(t.spineFile!.text.split('\n').slice(d.line! - 1, d.line! + 1).join('\n')).toMatch(/\{\s+"sel": "#nope"/);
    expect(ds[0]!.line).not.toBe(ds[1]!.line);
  });

  it('puts build-step-invalid at the bad step: a bad effect, and a step with both effect and preset', () => {
    const t = built([{ sel: '#h', effect: 'in', t: 0 }, { sel: '#p', effect: 'zoom', t: 0 }, { sel: '#i', effect: 'in', preset: 'fly-in', t: 0 }]);
    const ds = find(codes(t), 'build-step-invalid');
    expect(ds.map((d) => d.severity)).toEqual(['error', 'error']);
    expect(ds[0]!.message).toMatch(/unknown effect "zoom"/);
    expect(stepLines(t, ds[0]!)).toMatch(/\{\s+"sel": "#p"/);
    expect(ds[1]!.message).toMatch(/both effect and preset/);
    expect(stepLines(t, ds[1]!)).toMatch(/\{\s+"sel": "#i"/);
  });

  it('puts build-step-unknown-key at its step, as a warning', () => {
    const t = built([{ sel: '#h', effect: 'in', t: 0 }, { sel: '#p', effect: 'in', t: 0, colour: 1 }]);
    const [d, ...rest] = find(codes(t), 'build-step-unknown-key');
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ severity: 'warning', beat: 'c.a' });
    expect(d!.message).toMatch(/"colour"/);
    expect(stepLines(t, d!)).toMatch(/\{\s+"sel": "#p"/);
  });

  it('a builds-only beat has motion, so beat-no-motion is not reported', () => {
    const ds = codes(built([{ sel: '#h', effect: 'in', t: 0 }]));
    expect(find(ds, 'beat-no-motion')).toEqual([]);
    expect(ds).toEqual([]);
  });

  it('a beat whose steps all fail to lower still has no motion', () => {
    expect(find(codes(built([{ sel: '#h', effect: 'zoom', t: 0 }])), 'beat-no-motion')).toHaveLength(1);
  });

  it('issta26 (no builds) gets no build diagnostics, and beat-no-motion still follows registration', () => {
    const t = loadTalk(ISSTA);
    const r = recordTalk(t);
    const ds = validateTalk(t, r);
    expect(ds.filter((d) => d.code.startsWith('build-step-'))).toEqual([]);
    const noMotion = find(ds, 'beat-no-motion').map((d) => d.beat).sort();
    expect(noMotion).toEqual([...r.beats.values()].filter((b) => !b.registered).map((b) => b.id).sort());
  });

  it('puts preset-unknown and preset-param-invalid at their own steps', () => {
    const t = built([{ sel: '#h', preset: 'fade', t: 0 }, { sel: '#p', preset: 'fdae', t: 0 }, { sel: '#i', preset: 'rise', params: 'far', t: 0 }]);
    const [unknown, ...more] = find(codes(t), 'preset-unknown');
    expect(more).toEqual([]);
    expect(unknown!.message).toMatch(/"fdae" is not a known preset/);
    expect(stepLines(t, unknown!)).toMatch(/\{\s+"sel": "#p"/);
    const [param] = find(codes(t), 'preset-param-invalid');
    expect(param).toMatchObject({ severity: 'error', beat: 'c.a' });
    expect(stepLines(t, param!)).toMatch(/\{\s+"sel": "#i"/);
  });

  it('a step naming a talk preset is not unknown, and a step with other errors gets only build-step-invalid', () => {
    const t = mini(spineOf([{ id: 'c', scene: 'scenes/c.html', beats: [{ id: 'a', hold: 2, builds: [{ sel: '#h', preset: 'mine', t: 0 }, { sel: '#p', preset: 'fdae', t: -1 }] } as never] }], { presets: { mine: presetDoc('mine') } }), { 'scenes/c.html': SCENE }, A);
    const ds = codes(t);
    expect(find(ds, 'preset-unknown')).toEqual([]);
    expect(find(ds, 'build-step-invalid')).toHaveLength(1);
  });

  it('a talk preset whose defaults fail to expand is preset-invalid at presets.<id>, not at its steps', () => {
    const broken = { ...presetDoc('mine'), calls: [{ fn: 'anim', dur: 'dur * 1000', kf: [{ opacity: 0 }, { opacity: 1 }] }] };
    const lone = withPresets({ mine: broken });
    const [inv, ...rest] = find(codes(lone), 'preset-invalid');
    expect(rest).toEqual([]);
    expect(inv).toMatchObject({ file: 'talk.json', severity: 'error' });
    expect(inv!.message).toMatch(/^presets\.mine: calls\.0\.dur: 500 is not between/);
    expect(lone.spineFile!.text.split('\n')[inv!.line! - 1]).toContain('"mine": {');
    const used = mini(spineOf([{ id: 'c', scene: 'scenes/c.html', beats: [{ id: 'a', hold: 2, builds: [{ sel: '#h', preset: 'mine', t: 0 }, { sel: '#p', preset: 'mine', t: 0, params: { nope: 1 } }] } as never] }], { presets: { mine: broken } }), { 'scenes/c.html': SCENE }, A);
    const ds = codes(used);
    expect(find(ds, 'preset-invalid')).toHaveLength(1);
    expect(find(ds, 'preset-param-invalid')).toEqual([]);
  });

  it('a step dur that rescues a preset whose default dur fails still reports its own param problems', () => {
    const doc = { ...presetDoc('mine'), params: { x: { type: 'number', default: 1 } }, calls: [{ fn: 'anim', dur: 'dur * 200', kf: [{ opacity: 0 }, { opacity: 1 }] }] };
    const t = mini(spineOf([{ id: 'c', scene: 'scenes/c.html', beats: [{ id: 'a', hold: 2, builds: [{ sel: '#h', preset: 'mine', t: 0, dur: 0.1, params: { nope: 1 } }] } as never] }], { presets: { mine: doc } }), { 'scenes/c.html': SCENE }, A);
    const ds = codes(t);
    expect(find(ds, 'preset-invalid')).toHaveLength(1);
    expect(find(ds, 'preset-param-invalid').map((d) => d.severity)).toEqual(['warning']);
  });

  it('on an issta26 copy, a misspelled preset in tools.rr reports preset-unknown at its talk.json line', () => {
    const disk = diskHost(ISSTA);
    const spine = JSON.parse(disk.read('talk.json')!);
    const rr = spine.chapters.find((c: { id: string }) => c.id === 'tools').beats.find((b: { id: string }) => b.id === 'rr');
    rr.builds = [{ sel: '.scene', preset: 'fade-inn', t: 0 }];
    const text = JSON.stringify(spine, null, 2);
    const t = loadTalkFrom({ read: (rel) => (path.posix.normalize(rel) === 'talk.json' ? text : disk.read(rel)), exists: disk.exists }, path.resolve(ISSTA));
    const [d, ...rest] = find(validateTalk(t), 'preset-unknown');
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ file: 'talk.json', beat: 'tools.rr' });
    expect(text.split('\n').slice(d!.line! - 1, d!.line! + 1).join('\n')).toMatch(/"sel": ".scene"/);
    expect(fs.readFileSync(path.join(ISSTA, 'talk.json'), 'utf8')).not.toContain('fade-inn');
  });
});
