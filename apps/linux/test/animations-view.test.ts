import { describe, expect, it } from 'vitest';
import { SpineSnapshot } from '@sage/app-core/inspector';
import type { JsRow } from '@sage/app-core/animation-model';
import type { Cue } from '@sage/app-core/cues-protocol';
import type { Hold } from '@sage/app-core/talk-folder';
import { commandSchema } from '../src/shared/commands.ts';
import type { PresetCardView } from '../src/shared/state/animations.ts';
import {
  animTarget, askClaude, beatRowCount, isCatalogReady, knownPresets, lockReason, paneBars, paneRows, rowActions, rowView,
} from '../src/renderer/src/animations/animations-view.ts';

const { chapters } = SpineSnapshot.parse(JSON.stringify({
  chapters: [{
    id: 'line', label: 'The line', beats: [
      {
        id: 'title', label: 'Title', builds: [
          { sel: '#box', effect: 'in', t: 0 },
          { sel: '#box', preset: 'fly-in', start: 'after' },
          { sel: '#dot', preset: 'gone', start: 'after' },
          { sel: '#box', effect: 'out', start: 'after' },
          42,
        ],
      },
      { id: 'end', label: 'End', builds: [{ sel: '#box', preset: 'pulse', t: 1 }] },
    ],
  }],
}));
const catalog: PresetCardView[] = [
  { id: 'fly-in', name: 'Fly In', category: 'entrance', scope: 'builtin', description: null, made: null },
  { id: 'pulse', name: 'Pulse', category: 'emphasis', scope: 'library', description: null, made: null },
];

describe('animations view', () => {
  it('labels each row and picks its icon by kind', () => {
    const rows = paneRows({ mode: 'beat', chapters, ref: 'line.title', elementId: null, catalog, catalogReady: true });
    expect(rows.map(rowView).map(({ label, icon, detail }) => ({ label, icon, detail }))).toStrictEqual([
      { label: 'Appear', icon: 'entrance', detail: '#box' },
      { label: 'Fly In', icon: 'entrance', detail: '#box' },
      { label: 'gone', icon: 'unknown', detail: '#dot, missing preset' },
      { label: 'Disappear', icon: 'exit', detail: '#box' },
      { label: 'Invalid step', icon: 'invalid', detail: 'no target' },
    ]);
  });

  it('gives each icon a glyph and each row a stable key', () => {
    const [row] = paneRows({ mode: 'beat', chapters, ref: 'line.end', elementId: null, catalog, catalogReady: true });
    expect(rowView(row!)).toMatchObject({ key: 'build:line.end:0', icon: 'emphasis', glyph: '✦', locked: false });
  });

  it('lists an element across beats in element mode', () => {
    const rows = paneRows({ mode: 'element', chapters, ref: null, elementId: 'box', catalog, catalogReady: true });
    expect(rows.map((r) => `${r.beat}:${r.label}`)).toStrictEqual(['line.title:Appear', 'line.title:Fly In', 'line.title:Disappear', 'line.end:Pulse']);
  });

  it('has no rows without a beat, an element or a spine', () => {
    expect(paneRows({ mode: 'beat', chapters, ref: null, elementId: 'box', catalog, catalogReady: true })).toStrictEqual([]);
    expect(paneRows({ mode: 'element', chapters, ref: 'line.title', elementId: null, catalog, catalogReady: true })).toStrictEqual([]);
    expect(paneRows({ mode: 'beat', chapters: null, ref: 'line.title', elementId: null, catalog, catalogReady: true })).toStrictEqual([]);
  });

  it('does not flag presets as missing until the catalog is ready', () => {
    const rows = paneRows({ mode: 'beat', chapters, ref: 'line.title', elementId: null, catalog: [], catalogReady: false });
    expect(rows.map(rowView).slice(1, 3).map(({ icon, detail }) => ({ icon, detail }))).toStrictEqual([
      { icon: 'preset', detail: '#box' }, { icon: 'preset', detail: '#dot' },
    ]);
  });

  it('flags no preset after a failed catalog load, only after a successful one', () => {
    const state = { catalog: [], loading: false, status: 'The sidecar is not running.' };
    expect(isCatalogReady(state, true)).toBe(false);
    expect(isCatalogReady({ catalog, loading: false, status: null }, true)).toBe(true);
    expect(isCatalogReady({ catalog, loading: true, status: null }, true)).toBe(false);
    expect(isCatalogReady({ catalog, loading: false, status: null }, false)).toBe(false);
    const rows = paneRows({ mode: 'beat', chapters, ref: 'line.title', elementId: null, catalog: [], catalogReady: isCatalogReady(state, true) });
    expect(rowView(rows[1]!)).toMatchObject({ label: 'fly-in', icon: 'preset', detail: '#box' });
  });

  it('keys JS rows of one call site apart by their cue key', () => {
    const js = (sel: string): JsRow => ({
      origin: 'js', beat: 'line.title', sel, method: 'fadeIn', start: 0, label: 'fadeIn', lock: null, editable: false,
      cue: { origin: 'js', beat: 'line.title', file: 'talk.js', range: [10, 20], key: { method: 'fadeIn', sel, nth: 0, text: '' } } as JsRow['cue'],
    });
    const keys = [js('#a'), js('#b')].map((r) => rowView(r).key);
    expect(new Set(keys).size).toBe(2);
    expect(keys[0]).toBe('js:line.title:talk.js:10:fadeIn:#a:0');
  });

  it('counts a beat for the inspector link', () => {
    expect(beatRowCount(chapters, 'line.title', catalog)).toBe(5);
  });

  it('maps the catalog by preset id', () => {
    expect([...knownPresets(catalog)]).toStrictEqual([['fly-in', 'entrance'], ['pulse', 'emphasis']]);
  });

  it('targets only plain element ids, not addresses of unnamed elements', () => {
    expect(animTarget({ id: 'box' })).toBe('box');
    expect(animTarget({ id: 'g1>div.t' })).toBeNull();
    expect(animTarget(null)).toBeNull();
    for (const id of ['1box', 'hero.title', 'a b']) expect(animTarget({ id })).toBeNull();
    expect(animTarget({ id: '_hero-2' })).toBe('_hero-2');
  });
});

const jsCue = (over: Partial<Cue>): Cue => ({
  beat: 'line.end', origin: 'js', method: 'pulse', sel: '#box', key: { method: 'pulse', sel: '#box', nth: 0, text: "B.pulse('#box')" },
  file: 'beats/end.js', range: [4, 20], count: 1, calls: 1, start: 0, end: 4, targets: ['#box'],
  lock: 'helper', editable: [], opts: {}, t: 0, dur: 4, opacity: false, loc: { file: 'beats/end.js', line: 3, col: 1 }, ...over,
});
const holds: Hold[] = [
  { index: 1, at: 2, label: 'Title', backup: false, beat: 'line.title' },
  { index: 2, at: 5, label: 'End', backup: false, beat: 'line.end' },
];
const endRows = (cues: Cue[]) => paneRows({ mode: 'beat', chapters, ref: 'line.end', elementId: null, catalog, catalogReady: true, cues });
const jsRowOf = (cue: Cue): JsRow => {
  const row = endRows([cue]).find((r) => r.origin === 'js');
  if (!row || row.origin !== 'js') throw new Error('no JS row');
  return row;
};

describe('row timeline bars', () => {
  it('places each bar as a share of its beat timeline', () => {
    const rows = endRows([jsCue({})]);
    const bars = paneBars(rows, { chapters, catalog, cues: [jsCue({})] });
    expect(rows.map((r) => bars.get(rowView(r).key))).toStrictEqual([
      { left: 0, width: 100, start: 0, exact: true },
      { left: 25, width: 25, start: 1, exact: false },
    ]);
  });

  it('gives no bar to a step core drops, and a short one a visible minimum width', () => {
    const rows = paneRows({ mode: 'beat', chapters, ref: 'line.title', elementId: null, catalog, catalogReady: true, cues: [] });
    const bars = paneBars(rows, { chapters, catalog });
    expect(bars.get('build:line.title:0')).toStrictEqual({ left: 0, width: 100 / 2.6, start: 0, exact: false });
    expect([bars.get('build:line.title:2'), bars.get('build:line.title:4')]).toStrictEqual([undefined, undefined]);
    const short = [jsCue({ end: 0.01 })];
    expect(paneBars(endRows(short), { chapters, catalog, cues: short }).get(rowView(endRows(short)[0]!).key)).toMatchObject({ left: 0, width: 2 });
  });

  it('spans one beat per timeline in element mode', () => {
    const rows = paneRows({ mode: 'element', chapters, ref: null, elementId: 'box', catalog, catalogReady: true, cues: [] });
    expect(paneBars(rows, { chapters, catalog }).get('build:line.end:0')).toMatchObject({ left: 50, width: 50 });
  });

  it('anchors and scales an element row on its whole beat, as in beat mode', () => {
    const { chapters: mixed } = SpineSnapshot.parse(JSON.stringify({
      chapters: [{ id: 'c', label: 'C', beats: [{ id: 'b', label: 'B', builds: [{ sel: '#a', effect: 'in', t: 0 }, { sel: '#box', effect: 'in', start: 'after' }] }] }],
    }));
    const input = { chapters: mixed, catalog, catalogReady: true, ref: 'c.b', elementId: 'box' };
    const beat = paneRows({ ...input, mode: 'beat' });
    const element = paneRows({ ...input, mode: 'element' });
    expect(element.map((r) => rowView(r).key)).toStrictEqual(['build:c.b:1']);
    const inBeat = paneBars(beat, input).get('build:c.b:1');
    expect(inBeat).toMatchObject({ left: 50, width: 50, start: 1 });
    const inElement = paneBars(element, input);
    expect([...inElement]).toStrictEqual([['build:c.b:1', inBeat]]);
  });
});

describe('row actions', () => {
  it('moves, removes and plays a build step from its start', () => {
    const rows = paneRows({ mode: 'beat', chapters, ref: 'line.title', elementId: null, catalog, catalogReady: true, cues: [] });
    const first = rowActions(rows[0]!, { chapters, holds, start: 0 });
    expect(first).toStrictEqual({
      up: null,
      down: { type: 'anim.move', ref: 'line.title', from: 0, to: 1 },
      remove: { type: 'anim.remove', ref: 'line.title', index: 0 },
      play: [{ type: 'film.seek', t: 0 }, { type: 'film.next' }],
    });
    const last = rowActions(rows[4]!, { chapters, holds, start: 0 });
    expect([last?.up, last?.down]).toStrictEqual([{ type: 'anim.move', ref: 'line.title', from: 4, to: 3 }, null]);
    const [end] = endRows([]);
    expect(rowActions(end!, { chapters, holds, start: 1 })?.play).toStrictEqual([{ type: 'film.seek', t: 3 }, { type: 'film.next' }]);
    const tied: Hold[] = [holds[0]!, { ...holds[1]!, beat: 'line.other' }, { index: 3, at: 5, label: 'End', backup: false, beat: 'line.end' }];
    expect(rowActions(end!, { chapters, holds: tied, start: 1 })?.play).toStrictEqual([{ type: 'film.seek', t: 6 }, { type: 'film.next' }]);
  });

  it('gives locked JS rows no actions, only their lock reason', () => {
    const js = jsRowOf(jsCue({}));
    expect(rowView(js).locked).toBe(true);
    expect(rowActions(js, { chapters, holds, start: 0 })).toBeNull();
    expect(lockReason(js)).toBe('Made by a helper function in beats/end.js');
    expect(lockReason(jsRowOf(jsCue({ lock: null })))).toBe('Written in beats/end.js');
  });

  it('asks Claude about a JS row with its cue', () => {
    const cmd = askClaude(jsRowOf(jsCue({})));
    expect(cmd).toStrictEqual({
      type: 'claude.askAbout', topic: 'cue', beat: 'line.end', id: 'box',
      cue: { beat: 'line.end', method: 'pulse', sel: '#box', reason: 'Made by a helper function in beats/end.js', file: 'beats/end.js', line: 3 },
    });
    expect(commandSchema.parse(cmd)).toStrictEqual(cmd);
    const listed = askClaude(jsRowOf(jsCue({ sel: '.dots', loc: undefined })));
    expect(listed).not.toHaveProperty('id');
    expect(listed.cue).toStrictEqual({ beat: 'line.end', method: 'pulse', sel: '.dots', reason: 'Made by a helper function in beats/end.js', file: 'beats/end.js' });
  });

  it('takes the source line from the motion-file frame when a helper call points into lib/', () => {
    const lib = { file: 'lib/fx.js', line: 40, col: 3 };
    const helper = askClaude(jsRowOf(jsCue({ loc: lib, beatLoc: { file: 'beats/end.js', line: 7, col: 5 } })));
    expect(helper.cue).toMatchObject({ file: 'beats/end.js', line: 7 });
    const noFrame = askClaude(jsRowOf(jsCue({ loc: lib })));
    expect(noFrame.cue).not.toHaveProperty('line');
  });

  it('fits an oversized selector and lock reason into the command schema', () => {
    const long = askClaude(jsRowOf(jsCue({ sel: `.${'a'.repeat(600)}`, file: `beats/${'d/'.repeat(495)}end.js` })));
    expect(() => commandSchema.parse(long)).not.toThrow();
  });
});
