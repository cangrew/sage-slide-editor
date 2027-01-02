// One positive and one negative case per diagnostic code (PLAN 12.2), with locations.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lineCol, type Diagnostic } from '../src/diagnostics.ts';
import { loadTalk, type LoadedTalk } from '../src/load.ts';
import { validateTalk } from '../src/validate.ts';
import { ISSTA, mini, oneChapter, spineOf } from './helpers.ts';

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
});

describe('validate: connector reference checks (issta26)', () => {
  const CONNECTOR_CODES = ['connector-target-missing', 'connector-anchor-invalid', 'connector-head-orphan', 'connector-id-missing'];
  const DFB = 'scenes/dfb.html';
  const END = 'scenes/end.html';
  const WIRES = `<svg id="dfb-x-wires" class="x-wires" style="position:absolute;left:0;top:0;overflow:visible">
    <path id="w-ok" data-from="mp" data-to="mrep" data-from-anchor="bottom" data-to-anchor="0.5,0" d="M0 0L1 1"/>
    <path id="w-ok-head" data-head-of="w-ok" d="M0 0L1 1"/>
    <path id="w-lost" data-from="mp" data-to="nope" d="M0 0L1 1"/>
    <path data-from="mp" data-to="mrep" data-to-anchor="1.5,0" d="M0 0L1 1"/>
    <path id="h-orphan" data-head-of="gone" d="M0 0L1 1"/>
    <path data-head-of="w-ok" d="M0 0L2 2"/>
    <path id="w-mid" data-from="mp" data-to="mrep" data-from-anchor="middle" d="M0 0L1 1"/>
    <path data-to="mp" data-from="mrep" d="M0 0L3 3"/>
  </svg>
`;
  // a head in another scene names dfb's connector: deleting w-ok in one edit of dfb.html would leave it behind
  const FAR_HEAD = '<svg><path id="end-far-head" data-head-of="w-ok" d="M0 0L1 1"/></svg>\n';
  const inject = (dir: string, rel: string, snippet: string) => {
    const file = path.join(dir, rel);
    const src = fs.readFileSync(file, 'utf8');
    const cut = src.lastIndexOf('  </div>');
    const text = src.slice(0, cut) + snippet + src.slice(cut);
    fs.writeFileSync(file, text);
    return text;
  };
  const buildDir = path.join(ISSTA, 'build');
  const isConnector = (d: Diagnostic) => CONNECTOR_CODES.includes(d.code);
  let dir = '';
  let texts: Record<string, string> = {};
  let base: Diagnostic[] = [];
  let ds: Diagnostic[] = [];
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-wires-'));
    fs.cpSync(ISSTA, dir, { recursive: true, filter: (s) => s !== buildDir && !s.startsWith(buildDir + path.sep) });
    texts = { [DFB]: inject(dir, DFB, WIRES), [END]: inject(dir, END, FAR_HEAD) };
    base = validateTalk(loadTalk(ISSTA));
    ds = validateTalk(loadTalk(dir));
  });
  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
  const at = (file: string, needle: string) => ({ file, severity: 'warning', ...lineCol(texts[file]!, texts[file]!.indexOf(needle)) });

  it('issta26 itself has no connector diagnostics', () => {
    expect(base.filter(isConnector)).toEqual([]);
  });

  it('the modified copy adds only connector warnings', () => {
    expect(ds.filter((d) => !isConnector(d))).toEqual(base);
  });

  it('each connector warning fires once per fault at its attribute', () => {
    const expected: [string, [string, string][]][] = [
      ['connector-target-missing', [[DFB, 'data-to="nope"']]],
      ['connector-anchor-invalid', [[DFB, 'data-to-anchor="1.5,0"'], [DFB, 'data-from-anchor="middle"']]],
      ['connector-head-orphan', [[DFB, 'data-head-of="gone"'], [END, 'data-head-of="w-ok"']]],
      ['connector-id-missing', [
        [DFB, 'data-from="mp" data-to="mrep" data-to-anchor="1.5,0"'],
        [DFB, 'data-head-of="w-ok" d="M0 0L2 2"'],
        // the first attribute in the source, not in the fixed data-from, data-to order
        [DFB, 'data-to="mp" data-from="mrep"'],
      ]],
    ];
    for (const [code, spots] of expected) {
      const hits = find(ds, code);
      expect(hits, code).toHaveLength(spots.length);
      expect(hits, code).toEqual(expect.arrayContaining(spots.map(([file, needle]) => expect.objectContaining(at(file, needle)))));
    }
  });
});
