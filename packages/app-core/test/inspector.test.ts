import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { editOpTitle, MAX_BATCH_OPS, styleArgsPx } from '../src/edit-protocol.ts';
import {
  BeatOps, canvasCommand, canvasCommandValue, canvasMessageEditOp, canvasMessageNeedsReload, canvasObject, canvasRefusalStatus, describeCanvasObject,
  InspectorFormat, MAX_CANVAS_ITEMS, MAX_DROP_BYTES, parseCanvasMessage, parseCanvasStack, pluralTitle, SpineSnapshot,
} from '../src/inspector.ts';
import { loadSpine } from '../src/spine-file.ts';
import type { Hold } from '../src/talk-folder.ts';

const hold = (index: number, at: number, label: string): Hold => ({ index, at, label, backup: false });

describe('InspectorFormat', () => {
  it('numbers', () => {
    expect(InspectorFormat.number(120)).toBe('120');
    expect(InspectorFormat.number(120.5)).toBe('120.5');
    expect(InspectorFormat.number(0.25)).toBe('0.25');
    expect(InspectorFormat.number(13.499999)).toBe('13.5');
    expect(InspectorFormat.number(-3)).toBe('-3');
    expect(InspectorFormat.number(Number.NaN)).toBe('');
    expect(InspectorFormat.seconds(5.5)).toBe('5.5 s');
    for (const [text, v] of [['120', 120], [' 120.5 ', 120.5], ['120px', 120], ['1.5 s', 1.5], ['1,5', 1.5], ['1.25×', 1.25], ['2x', 2]] as const) {
      expect(InspectorFormat.parse(text), text).toBe(v);
    }
    expect(InspectorFormat.parse('abc')).toBeUndefined();
    expect(InspectorFormat.parse('')).toBeUndefined();
    expect(InspectorFormat.parse('px')).toBeUndefined();
    expect(InspectorFormat.parse('1e999')).toBeUndefined();
  });

  it('notes', () => {
    expect(InspectorFormat.wordCount('')).toBe(0);
    expect(InspectorFormat.wordCount('Thank you. I am Kevin \u2014 from UCF.')).toBe(7);
    expect(InspectorFormat.wordCount('  one\ntwo\tthree  ')).toBe(3);
    expect(InspectorFormat.notesSummary('')).toBe('0 words');
    expect(InspectorFormat.notesSummary('hello')).toBe('1 word · about 0 s');
    expect(InspectorFormat.notesSummary(Array(150).fill('w').join(' '))).toBe('150 words · about 1 min');
    expect(InspectorFormat.notesSummary(Array(50).fill('w').join(' '))).toBe('50 words · about 20 s');
  });

  it('holds', () => {
    expect(InspectorFormat.nudged(5, 0.1)).toBe(5.1);
    expect(InspectorFormat.nudged(0.05, -0.1)).toBe(0);
    expect(InspectorFormat.nudged(2.345, 0.5)).toBe(2.85);
    expect(InspectorFormat.relativeHolds([hold(1, 5, 'A'), hold(2, 13.5, 'B'), hold(3, 20.5, 'C')])).toStrictEqual({ 1: 5, 2: 8.5, 3: 7 });
    // Unsorted input is read in time order.
    expect(InspectorFormat.relativeHolds([hold(2, 13.5, 'B'), hold(1, 5, 'A')])).toStrictEqual({ 1: 5, 2: 8.5 });
  });
});

const SPINE = `{"format":"sage-talk/1","title":"T","chapters":[
  {"id":"line","label":"The line","scene":"scenes/line.html","motion":"beats/line.js","beats":[
    {"id":"title","label":"Title","notes":"Hi.","hold":5},{"id":"beat","label":"B"},{"id":"beat-2","label":"C","backup":true}]},
  {"id":"omt","label":"OMT","dark":true,"private":true,"scene":"scenes/omt.html","beats":[{"id":"x","label":"X"}]}]}`;
const spine = (text = SPINE) => SpineSnapshot.parse(text);

describe('SpineSnapshot', () => {
  it('reads refs, locates beats and finds beats by file', () => {
    const s = spine();
    expect(s.refs).toStrictEqual(['line.title', 'line.beat', 'line.beat-2', 'omt.x']);
    const found = s.locate('line.beat')!;
    expect(found.chapter.id).toBe('line');
    expect(found.index).toBe(1);
    expect(found.beat.label).toBe('B');
    expect(found.beat.hold).toBeUndefined();
    expect(s.locate('omt.x')?.chapter.private).toBe(true);
    expect(s.chapter('omt')?.dark).toBe(true);
    expect(s.chapter('nope')).toBeUndefined();
    expect(s.locate('nope.x')).toBeUndefined();
    expect(s.locate('line')).toBeUndefined();
    expect(s.locate('line.nope')).toBeUndefined();
    expect(s.beatsTouching(['scenes/omt.html'])).toStrictEqual(new Set(['omt.x']));
    expect(s.beatsTouching(['beats/line.js'])).toStrictEqual(new Set(['line.title', 'line.beat', 'line.beat-2']));
    expect(s.beatsTouching(['beats/omt.js'])).toStrictEqual(new Set(['omt.x'])); // the motion file by convention
    expect(s.beatsTouching(['theme.css']).size).toBe(0);
  });

  it('defaults a missing label to the id and missing beats to none, and keeps null optionals absent', () => {
    const s = spine('{"chapters":[{"id":"a","scene":null},{"id":"b","label":"B","beats":[{"id":"z","label":"Z","notes":null,"hold":null}]}]}');
    expect(s.chapters[0]).toStrictEqual({ id: 'a', label: 'a', beats: [] });
    expect(s.chapters[1]!.beats[0]).toStrictEqual({ id: 'z', label: 'Z' });
  });

  it('parses beat builds and the top-level presets map', () => {
    const fade = { sel: '#d4c', effect: 'in', t: 0, dur: 0.4, preset: 'fade' };
    const s = spine(`{"presets":{"fade":{"keyframes":[]},"pop":3},"chapters":[{"id":"tools","beats":[
      {"id":"d4c","label":"D","builds":${JSON.stringify([fade])}},{"id":"none","label":"N","builds":[]}]}]}`);
    expect(s.locate('tools.d4c')?.beat.builds).toStrictEqual([fade]);
    expect(s.locate('tools.none')?.beat.builds).toStrictEqual([]);
    expect({ ...s.presets }).toStrictEqual({ fade: { keyframes: [] }, pop: 3 });
  });

  it('keeps every step loose and verbatim, at its talk.json index', () => {
    const bad = { effect: 'spin', t: 'soon', extra: [1] };
    const step = { sel: '#a', effect: 'in', t: 0 };
    const s = spine(`{"presets":[1],"chapters":[{"id":"a","beats":[
      {"id":"x","label":"X","builds":${JSON.stringify([bad, 7, null, ['no']])}},
      {"id":"z","label":"Z","builds":${JSON.stringify(['todo: fade', step])}}]}]}`);
    expect(s.locate('a.x')?.beat.builds).toStrictEqual([bad, 7, null, ['no']]);
    expect(s.locate('a.z')?.beat.builds?.[1]).toStrictEqual(step);
    expect({ ...s.presets }).toStrictEqual({});
  });

  it('keeps a builds member that is not an array apart, so writers do not clobber it', () => {
    const s = spine(`{"chapters":[{"id":"a","beats":[
      {"id":"y","label":"Y","builds":"nope"},{"id":"o","label":"O","builds":{"sel":"#a"}}]}]}`);
    expect(s.locate('a.y')?.beat).toStrictEqual({ id: 'y', label: 'Y', malformedBuilds: 'nope' });
    expect(s.locate('a.o')?.beat).toStrictEqual({ id: 'o', label: 'O', malformedBuilds: { sel: '#a' } });
  });

  it('does not read inherited keys as presets', () => {
    const s = spine('{"presets":{"fade":{}},"chapters":[]}');
    expect(Object.hasOwn(s.presets, 'fade')).toBe(true);
    expect('constructor' in s.presets).toBe(false);
    expect(s.presets['toString']).toBeUndefined();
    expect('toString' in new SpineSnapshot([]).presets).toBe(false);
  });

  it('parses old snapshots without builds or presets', () => {
    const s = spine();
    expect({ ...s.presets }).toStrictEqual({});
    expect(s.locate('line.title')?.beat).toStrictEqual({ id: 'title', label: 'Title', notes: 'Hi.', hold: 5 });
    expect({ ...new SpineSnapshot(s.chapters).presets }).toStrictEqual({});
  });

  it('reports a beat whose builds changed', () => {
    const before = spine('{"chapters":[{"id":"a","beats":[{"id":"x","label":"X","builds":[{"sel":"#p","effect":"in","t":0}]}]}]}');
    const after = spine('{"chapters":[{"id":"a","beats":[{"id":"x","label":"X","builds":[{"sel":"#p","effect":"in","t":1}]}]}]}');
    expect(SpineSnapshot.changedBeats(before, after)).toStrictEqual(new Set(['a.x']));
  });

  it('rejects malformed spines', () => {
    expect(() => spine('{"chapters":[{"label":"no id"}]}')).toThrow();
    expect(() => spine('not json')).toThrow();
    expect(SpineSnapshot.tryParse('not json')).toBeUndefined();
    expect(SpineSnapshot.tryParse(SPINE)?.refs.length).toBe(4);
  });

  it('reports the beats that changed between two snapshots', () => {
    const s = spine();
    const edited = spine(SPINE.replace('"label":"B"', '"label":"B2"').replace('{"id":"x","label":"X"}', '{"id":"x","label":"X"},{"id":"y","label":"Y"}'));
    expect(SpineSnapshot.changedBeats(s, edited)).toStrictEqual(new Set(['line.beat', 'omt.y']));
    expect(SpineSnapshot.changedBeats(undefined, edited).size).toBe(0);
  });

  it('loads talk.json from a talk folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'inspector-'));
    expect(loadSpine(dir)).toBeUndefined();
    writeFileSync(join(dir, 'talk.json'), SPINE);
    expect(loadSpine(dir)?.refs.length).toBe(4);
    writeFileSync(join(dir, 'talk.json'), '{');
    expect(loadSpine(dir)).toBeUndefined();
  });
});

describe('BeatOps', () => {
  it('builds talk.edit ops', () => {
    const s = spine();
    expect(BeatOps.insertAfter('line.title', s)).toStrictEqual({ op: 'insertBeat', args: { chapter: 'line', index: 1, beat: { id: 'beat-3', label: 'New beat', hold: 2 } } });
    expect(BeatOps.insertAfter('omt.x', s, 4)).toStrictEqual({ op: 'insertBeat', args: { chapter: 'omt', index: 1, beat: { id: 'beat', label: 'New beat', hold: 4 } } });
    expect(BeatOps.duplicate('line.title', s)).toStrictEqual({ op: 'duplicateBeat', args: { ref: 'line.title', newId: 'title-2', label: 'Title (copy)' } });
    expect(BeatOps.delete('omt.x', s)).toStrictEqual({ op: 'deleteBeat', args: { ref: 'omt.x' } });
    expect(BeatOps.delete('omt.nope', s)).toBeUndefined();
    expect(BeatOps.move('line.title', -1, s)).toBeUndefined();
    expect(BeatOps.move('line.title', 1, s)).toStrictEqual({ op: 'moveBeat', args: { ref: 'line.title', chapter: 'line', index: 1 } });
    expect(BeatOps.move('line.beat-2', 1, s)).toBeUndefined();
    expect(BeatOps.move('line.beat-2', -1, s)).toStrictEqual({ op: 'moveBeat', args: { ref: 'line.beat-2', chapter: 'line', index: 1 } });
    expect(BeatOps.move('nope.x', 1, s)).toBeUndefined();
    expect(BeatOps.insertAfter('nope.x', s)).toBeUndefined();
    expect(BeatOps.duplicate('nope.x', s)).toBeUndefined();
  });
});

describe('canvas messages', () => {
  it('describes ids and addresses', () => {
    expect(describeCanvasObject('c1-eye')).toBe('#c1-eye');
    expect(describeCanvasObject('g1>div.t')).toBe('div.t in #g1');
    expect(describeCanvasObject('c4>p.sub:1')).toBe('p.sub in #c4');
    expect(describeCanvasObject('g1>div.mini>div.ico')).toBe('div.ico in #g1');
  });

  it('parses select, move, resize, text and rebind', () => {
    const select = { kind: 'canvas', type: 'select', id: 'a', tag: 'div', left: 100, top: 100.5, width: 200, height: 100, fontSize: 16, movable: true, editable: false, html: null, src: null };
    expect(parseCanvasMessage(select)).toStrictEqual({ type: 'select', object: canvasObject({ id: 'a', left: 100, top: 100.5, width: 200, height: 100 }) });
    expect(parseCanvasMessage({ type: 'select', id: null })).toStrictEqual({ type: 'select' });
    expect(parseCanvasMessage({ type: 'select', id: null, scope: null })).toStrictEqual({ type: 'select', scope: null }); // leaving a drawing
    expect(parseCanvasMessage({ type: 'select', id: null, scope: 7 })).toStrictEqual({ type: 'select' });
    expect(parseCanvasMessage({ ...select, tag: undefined })).toBeUndefined();
    const withSrc = parseCanvasMessage({ ...select, html: 'Hi', src: 'a.png' });
    expect(withSrc).toStrictEqual({ type: 'select', object: canvasObject({ id: 'a', left: 100, top: 100.5, width: 200, height: 100, html: 'Hi', src: 'a.png' }) });

    const move = parseCanvasMessage({ type: 'move', id: 'a', left: 140, top: 100 })!;
    expect(move).toStrictEqual({ type: 'move', id: 'a', left: 140, top: 100 });
    expect(canvasMessageEditOp(move)).toStrictEqual({ op: 'setStyle', args: { id: 'a', style: styleArgsPx({ left: 140, top: 100 }) } });
    // an object in the page flow: the move makes it position:relative
    const flow = parseCanvasMessage({ type: 'move', id: 't-h', left: 40, top: 25, position: 'relative' })!;
    expect(flow).toStrictEqual({ type: 'move', id: 't-h', left: 40, top: 25, position: 'relative' });
    expect(canvasMessageEditOp(flow)).toStrictEqual({ op: 'setStyle', args: { id: 't-h', style: { left: 40, top: 25, position: 'relative' } } });
    const resize = parseCanvasMessage({ type: 'resize', id: 'b', left: 600, top: 400, width: 340, height: 220 })!;
    expect(canvasMessageEditOp(resize)).toStrictEqual({ op: 'setStyle', args: { id: 'b', style: styleArgsPx({ left: 600, top: 400, width: 340, height: 220 }) } });
    const flowResize = parseCanvasMessage({ type: 'resize', id: 'b', left: 1, top: 2, width: 3, height: 4, position: 'relative' })!;
    expect(flowResize).toStrictEqual({ type: 'resize', id: 'b', left: 1, top: 2, width: 3, height: 4, position: 'relative' });
    expect(canvasMessageEditOp(flowResize)).toStrictEqual({ op: 'setStyle', args: { id: 'b', style: { left: 1, top: 2, width: 3, height: 4, position: 'relative' } } });

    const text = parseCanvasMessage({ type: 'text', id: 'h', html: 'Hi <b>x</b>' })!;
    expect(canvasMessageEditOp(text)).toStrictEqual({ op: 'setText', args: { id: 'h', html: 'Hi <b>x</b>' } });
    expect(canvasMessageNeedsReload(parseCanvasMessage({ type: 'text', id: 'h', html: 'Hi' })!)).toBe(false);
    // an edit that replaced the words a word-by-word reveal animates reloads the film
    const words = parseCanvasMessage({ type: 'text', id: 't-h', html: '<span class="w">Hi</span>', rebind: true })!;
    expect(words).toStrictEqual({ type: 'text', id: 't-h', html: '<span class="w">Hi</span>', rebind: true });
    expect(canvasMessageNeedsReload(words)).toBe(true);
    expect(canvasMessageEditOp(words)).toStrictEqual({ op: 'setText', args: { id: 't-h', html: '<span class="w">Hi</span>' } });
    const rebind = parseCanvasMessage({ type: 'rebind' })!;
    expect(rebind).toStrictEqual({ type: 'rebind' });
    expect(canvasMessageEditOp(rebind)).toBeUndefined();
    expect(canvasMessageNeedsReload(rebind)).toBe(true);
    expect(parseCanvasMessage({ type: 'refused', id: 'blk', reason: 'block-children' })).toStrictEqual({ type: 'refused', id: 'blk', reason: 'block-children' });
    expect(parseCanvasMessage({ type: 'refused', id: 'blk' })).toStrictEqual({ type: 'refused', id: 'blk', reason: '' });
    expect(parseCanvasMessage({ type: 'refused' })).toBeUndefined();
    const del = parseCanvasMessage({ type: 'delete', id: 'b' })!;
    expect(del).toStrictEqual({ type: 'delete', id: 'b' });
    expect(canvasMessageEditOp(del)).toBeUndefined();
    expect(parseCanvasMessage({ type: 'delete' })).toBeUndefined();
    const arrow = parseCanvasMessage({ type: 'arrow', id: 'arr', from: { x: 200, y: 300 }, to: { x: 720.5, y: 380 } })!;
    expect(arrow).toStrictEqual({ type: 'arrow', id: 'arr', from: { x: 200, y: 300 }, to: { x: 720.5, y: 380 } });
    expect(canvasMessageEditOp(arrow)).toBeUndefined(); // hosts ignore it until A8.10
    expect(parseCanvasMessage({ type: 'arrow', id: 'arr', from: { x: 200 }, to: { x: 1, y: 2 } })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'arrow', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } })).toBeUndefined();
    const convert = parseCanvasMessage({ type: 'convert', id: 'arr', end: 'head', target: 'bugchip', anchor: 'left' })!;
    expect(convert).toStrictEqual({ type: 'convert', id: 'arr', end: 'head', target: 'bugchip', anchor: 'left' });
    expect(canvasMessageEditOp(convert)).toBeUndefined(); // the host's convertArrow wiring is another sub-issue
    expect(parseCanvasMessage({ type: 'convert', id: 'arr', end: 'tail', target: 'need1', anchor: '0.25,0.5' })).toMatchObject({ end: 'tail' });
    for (const bad of [{ end: 'to' }, { target: '' }, { target: 'x'.repeat(1025) }, { anchor: 'a'.repeat(65) }, { anchor: 3 }, { id: undefined }]) {
      expect(parseCanvasMessage({ type: 'convert', id: 'arr', end: 'head', target: 'bugchip', anchor: 'left', ...bad })).toBeUndefined();
    }
    expect(parseCanvasMessage({ type: 'menu', id: 'b', x: 750, y: 500 })).toStrictEqual({ type: 'menu', id: 'b', x: 750, y: 500 });
    expect(parseCanvasMessage({ type: 'menu', id: null, x: 5, y: 6 })).toStrictEqual({ type: 'menu', x: 5, y: 6 });
    expect(parseCanvasMessage({ type: 'menu', id: 'b', x: Number.NaN, y: 1 })).toBeUndefined();
    const drop = { type: 'drop', name: 'pic.png', mime: 'image/png', data: 'QUFB', x: 960, y: 540 };
    expect(parseCanvasMessage(drop)).toStrictEqual(drop);
    expect(canvasMessageEditOp(parseCanvasMessage(drop)!)).toBeUndefined();
    expect(parseCanvasMessage({ ...drop, data: 1 })).toBeUndefined();
    expect(parseCanvasMessage({ ...drop, y: undefined })).toBeUndefined();
    expect(parseCanvasMessage({ ...drop, data: 'A'.repeat(Math.ceil(MAX_DROP_BYTES / 3) * 4 + 4) })).toBeUndefined(); // over the cap
    expect(parseCanvasMessage({ ...drop, data: '<html>' })).toBeUndefined(); // not base64
    expect(parseCanvasMessage({ ...drop, mime: 'text/html' })).toBeUndefined();
    for (const name of ['../../.bashrc', 'a\\b.png', 'a\0.png', '', 'x'.repeat(256)]) expect(parseCanvasMessage({ ...drop, name })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'move', id: 'a' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'resize', id: 'a', left: 1 })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'text', id: 'a' })).toBeUndefined();
    expect(parseCanvasMessage({ kind: 'ready' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'nope' })).toBeUndefined();
    expect(parseCanvasMessage(null)).toBeUndefined();
    expect(parseCanvasMessage([1])).toBeUndefined();
    expect(canvasMessageNeedsReload(move)).toBe(false);
  });

  it('parses connect, and drops an oversized or malformed one', () => {
    const connect = { kind: 'canvas', type: 'connect', root: 's1', from: 'a', to: 'b', anchors: { from: 'auto', to: 'auto' }, d: 'M 278.57 200 L 600 404.55', heads: ['to'] };
    const { kind, ...want } = connect;
    const m = parseCanvasMessage(connect)!;
    expect(m).toStrictEqual(want);
    expect(canvasMessageEditOp(m)).toBeUndefined();
    const oneEnd = { type: 'connect', root: 's1', to: 'b', anchors: { to: '0.5,0' }, d: 'M 1500 200 L 900 440', heads: [] };
    expect(parseCanvasMessage(oneEnd)).toStrictEqual(oneEnd);
    const named = { ...oneEnd, anchors: { to: 'top-left' }, d: 'M 1 2 C 3 4 5 6 7 8 L 9 0' };
    expect(parseCanvasMessage(named)).toStrictEqual(named);
    const bad: Record<string, unknown>[] = [
      { from: undefined, to: undefined, anchors: {} }, // no attached end
      { root: 'x'.repeat(257) }, { from: 'x'.repeat(257) }, // key length
      { anchors: { from: 'x'.repeat(65), to: 'auto' } }, { anchors: { from: 'auto' } }, { anchors: { from: 'auto', to: 'auto', via: 'auto' } },
      { d: 'M 1 2' + ' L 3 4'.repeat(700) }, { d: 'M NaN 2 L 3 4' }, { d: 'M 1e999 2 L 3 4' }, { d: 'M 1 2 Z' }, { d: 7 },
      { heads: ['to', 'nope'] }, { heads: 'to' }, { heads: ['to', 'to'] }, { root: 5 },
      { d: 'M 1 2 C 3 4' }, { d: 'M 1 2 L 3 4 5' }, { anchors: { from: 'auto', to: '" onmouseover="x' } }, { anchors: { from: 'auto', to: '2,0' } },
      { root: '' }, { from: 'a>b' }, { to: 'a b' }, { to: '1a' },
    ];
    for (const b of bad) expect(parseCanvasMessage({ ...connect, ...b })).toBeUndefined();
  });

  it('parses a select with and without svg info, and drops an oversized or malformed svg block', () => {
    const select = { type: 'select', id: 'dia>svg>g>rect', tag: 'rect', left: 0, top: 0, width: 160, height: 80, fontSize: 16, movable: false, editable: false, html: null, src: null, scope: 'dia>svg' };
    const svg = {
      kind: 'rect', attrs: { x: '0', y: '0', width: '40', height: '20', fill: '#c33' },
      paint: { fill: '#cc3333', stroke: 'none', strokeWidth: 1, dash: 'none', cap: 'butt' },
      truncated: false, axisAligned: true, textEditable: false, connector: null,
    };
    const base = canvasObject({ id: 'dia>svg>g>rect', tag: 'rect', width: 160, height: 80, movable: false });
    expect(parseCanvasMessage(select)).toStrictEqual({ type: 'select', object: base, scope: 'dia>svg' });
    expect(parseCanvasMessage({ ...select, svg })).toStrictEqual({ type: 'select', object: { ...base, svg }, scope: 'dia>svg' });
    expect(parseCanvasMessage({ ...select, svg: null })).toStrictEqual({ type: 'select', object: base, scope: 'dia>svg' });
    const connector = { ...svg, kind: 'path', connector: { from: 'dia', to: null, fromAnchor: 'auto', toAnchor: '0.5,0', route: 'straight' } };
    expect(parseCanvasMessage({ ...select, svg: connector })).toStrictEqual({ type: 'select', object: { ...base, svg: connector }, scope: 'dia>svg' });
    const manyAttrs = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`data-a${i}`, 'x']));
    for (const bad of [
      { ...svg, attrs: manyAttrs },
      { ...svg, attrs: { d: 'M 0 0 '.repeat(1000) } },
      { ...svg, attrs: { ['x'.repeat(65)]: '1' } },
      { ...svg, kind: 'k'.repeat(33) },
      { ...svg, paint: { ...svg.paint, fill: 'f'.repeat(257) } },
      { ...svg, axisAligned: 'yes' },
      { ...svg, truncated: 'no' },
      { ...svg, connector: { from: 1, to: null, fromAnchor: 'auto', toAnchor: 'auto', route: 'straight' } },
      { ...svg, paint: { ...svg.paint, strokeWidth: true } },
      { ...svg, attrs: Object.fromEntries(Array.from({ length: 100000 }, (_, i) => [`a${i}`, 'x'])) },
      { ...svg, attrs: ['x'] },
      'rect',
    ]) {
      expect(parseCanvasMessage({ ...select, svg: bad })).toStrictEqual({ type: 'select', object: base, scope: 'dia>svg' });
    }
    const percent = { ...svg, paint: { ...svg.paint, strokeWidth: '10%' } };
    expect(parseCanvasMessage({ ...select, svg: percent })).toStrictEqual({ type: 'select', object: { ...base, svg: percent }, scope: 'dia>svg' });
    const full = parseCanvasMessage({ ...select, svg: { ...svg, attrs: Object.fromEntries(Object.entries(manyAttrs).slice(0, 32)) } });
    expect(full?.type === 'select' && Object.keys(full.object?.svg?.attrs ?? {}).length).toBe(32);
  });

  it('maps an svg message to setSvgAttrs, and drops a malformed one', () => {
    const msg = { type: 'svg', id: 'dia>svg>g>rect', attrs: { x: 10, y: 5.25, stroke: '#000', fill: null } };
    const parsed = parseCanvasMessage(msg);
    expect(parsed).toStrictEqual(msg);
    expect(canvasMessageEditOp(parsed!)).toStrictEqual({ op: 'setSvgAttrs', args: { id: 'dia>svg>g>rect', attrs: msg.attrs } });
    for (const bad of [
      { attrs: {} },
      { attrs: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`data-a${i}`, 1])) },
      { attrs: Object.fromEntries(Array.from({ length: 100000 }, (_, i) => [`a${i}`, 1])) },
      { attrs: { ['x'.repeat(65)]: 1 } },
      { attrs: { x: Infinity } },
      { attrs: { x: NaN } },
      { attrs: { d: 'M 0 0 '.repeat(1000) } },
      { attrs: { x: true } },
      { attrs: { x: { toString: 1 } } },
      { attrs: ['x'] },
      { attrs: 'x=1' },
      { id: undefined },
      { id: 'i'.repeat(1025) },
      { reload: 'yes' },
    ]) {
      expect(parseCanvasMessage({ ...msg, ...bad })).toBeUndefined();
    }
  });

  it('parses the nodes message, and drops a malformed one (C2.15)', () => {
    const on = { type: 'nodes', id: 'need1>svg>path', active: true, count: 3, selected: { index: 1, x: 121, y: 88.5 } };
    expect(parseCanvasMessage(on)).toStrictEqual(on);
    expect(parseCanvasMessage({ ...on, selected: null })).toStrictEqual({ ...on, selected: null });
    expect(parseCanvasMessage({ type: 'nodes', active: false })).toStrictEqual({ type: 'nodes', active: false });
    for (const bad of [{ count: -1 }, { count: 1.5 }, { id: '' }, { id: undefined }, { selected: { index: 1, x: NaN, y: 0 } },
      { selected: { index: -1, x: 0, y: 0 } }, { active: 'yes' }]) {
      expect(parseCanvasMessage({ ...on, ...bad })).toBeUndefined();
    }
  });

  it('reloads the film after an svg move of a part with an inline dash (nl1)', () => {
    const moved = { type: 'svg', id: 'nl1', attrs: { transform: 'translate(1 0)' } };
    expect(canvasMessageNeedsReload(parseCanvasMessage(moved)!)).toBe(false);
    const dashed = parseCanvasMessage({ ...moved, reload: true });
    expect(dashed).toStrictEqual({ ...moved, reload: true });
    expect(canvasMessageNeedsReload(dashed!)).toBe(true);
    expect(canvasMessageEditOp(dashed!)).toStrictEqual({ op: 'setSvgAttrs', args: { id: 'nl1', attrs: moved.attrs } });
    expect(parseCanvasMessage({ ...moved, reload: false })).toStrictEqual(moved);
  });

  it('maps a wire message to the connector\'s setSvgAttrs and its heads\' d in one batch, and drops a malformed one', () => {
    const msg = { type: 'wire', id: 'w1', end: 'to', attrs: { d: 'M 0 0 L 9 0', 'data-to': 'b', 'data-to-anchor': null }, heads: [{ id: 'w1-h', d: 'M 9 0 Z' }] };
    const target = { op: 'setSvgAttrs', args: { id: 'w1', attrs: msg.attrs } } as const;
    expect(parseCanvasMessage(msg)).toStrictEqual(msg);
    expect(canvasMessageEditOp(parseCanvasMessage(msg)!)).toStrictEqual({ op: 'batch', args: { title: editOpTitle(target),
      ops: [target, { op: 'setSvgAttrs', args: { id: 'w1-h', attrs: { d: 'M 9 0 Z' } } }] } });
    expect(canvasMessageEditOp(parseCanvasMessage({ ...msg, heads: [] })!)).toStrictEqual(target);
    for (const bad of [{ end: 'mid' }, { heads: undefined }, { heads: Array(5).fill(msg.heads[0]) }, { heads: [{ id: '', d: '' }] }, { attrs: {} }]) {
      expect(parseCanvasMessage({ ...msg, ...bad })).toBeUndefined();
    }
  });

  it('words a refused press by its reason', () => {
    expect(canvasRefusalStatus('blk', 'block-children')).toMatch(/^#blk holds other blocks/);
    expect(canvasRefusalStatus('w1', 'connector-attached')).toBe('#w1 is attached at both ends: drag an end handle to move it.');
  });

  it('parses the build info and stack (opts.build)', () => {
    const base = { type: 'select', id: 'a', tag: 'div', left: 1, top: 2, width: 3, height: 4, fontSize: 16, movable: true, editable: false };
    const paint = { fill: '#cc3333', borderWidth: 3, borderStyle: 'dashed', borderColor: '#00ff00', radius: 12, opacity: 0.5 };
    expect(parseCanvasMessage({ ...base, cls: 'x-box', made: 'app', paint, root: 's1' })).toStrictEqual({
      type: 'select', object: canvasObject({ id: 'a', left: 1, top: 2, width: 3, height: 4, cls: 'x-box', made: 'app', paint, root: 's1' }),
    });
    // made and root null: left out
    expect(parseCanvasMessage({ ...base, cls: '', made: null, paint, root: null })).toStrictEqual({
      type: 'select', object: canvasObject({ id: 'a', left: 1, top: 2, width: 3, height: 4, cls: '', paint }),
    });
    expect(parseCanvasMessage({ ...base, paint: { fill: 1 } })).toBeUndefined();
    expect(parseCanvasMessage({ ...base, cls: '', paint, rotate: 30 })).toStrictEqual({
      type: 'select', object: canvasObject({ id: 'a', left: 1, top: 2, width: 3, height: 4, cls: '', paint, rotate: 30 }),
    });
    expect(parseCanvasMessage({ ...base, rotate: '30deg' })).toBeUndefined();
    expect(parseCanvasMessage({ ...base, rotatable: false })).toStrictEqual({
      type: 'select', object: canvasObject({ id: 'a', left: 1, top: 2, width: 3, height: 4, rotatable: false }),
    });
    expect(parseCanvasMessage({ ...base, rotatable: 'yes' })).toBeUndefined();
    const elliptical = { ...paint, radius: null };
    expect(parseCanvasMessage({ ...base, cls: '', paint: elliptical })).toStrictEqual({
      type: 'select', object: canvasObject({ id: 'a', left: 1, top: 2, width: 3, height: 4, cls: '', paint: elliptical }),
    });
    const stack = [{ id: 'a', z: 'auto', position: 'absolute' }, { id: 'b', z: 2, position: 'absolute' }, { id: null, z: 'auto', position: 'static' }];
    expect(parseCanvasStack(stack)).toStrictEqual(stack);
    expect(parseCanvasStack([{ id: 'a', z: 'top', position: 'static' }])).toBeUndefined();
    expect(parseCanvasStack(null)).toBeUndefined();
  });

  it('parses the format-bar messages', () => {
    const select = {
      type: 'select', id: 't', tag: 'h1', left: 0, top: 0, width: 900, height: 120, fontSize: 104, movable: false, editable: true, html: 'Hi', src: null,
      rect: { x: 120.5, y: 80, w: 450, h: 60 },
      text: { bold: true, italic: false, underline: false, color: '#ffffff', align: 'center', family: 'Manrope, sans-serif' },
    };
    const parsed = parseCanvasMessage(select);
    expect(parsed?.type).toBe('select');
    const o = parsed?.type === 'select' ? parsed.object : undefined;
    expect(o?.rect).toStrictEqual({ x: 120.5, y: 80, w: 450, h: 60 });
    expect(o?.text).toStrictEqual({ bold: true, italic: false, underline: false, color: '#ffffff', align: 'center', family: 'Manrope, sans-serif' });

    const style = parseCanvasMessage({ type: 'style', id: 't', style: { fontWeight: '400', textDecoration: null } })!;
    expect(style).toStrictEqual({ type: 'style', id: 't', style: { fontWeight: '400', textDecoration: null } });
    expect(canvasMessageEditOp(style)).toStrictEqual({ op: 'setStyle', args: { id: 't', style: { fontWeight: '400', textDecoration: null } } });
    expect(canvasMessageEditOp(parseCanvasMessage({ type: 'style', id: 't', style: { fontSize: 72 } })!)).toStrictEqual({ op: 'setStyle', args: { id: 't', style: { fontSize: 72 } } });
    expect(parseCanvasMessage({ type: 'style', id: 't', style: {} })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'style', id: 't' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'style', id: 't', style: { fontSize: true } })).toBeUndefined();

    expect(parseCanvasMessage({ type: 'editing', id: 't' })).toStrictEqual({ type: 'editing', id: 't' });
    expect(parseCanvasMessage({ type: 'editing', id: null })).toStrictEqual({ type: 'editing' });
    expect(canvasMessageEditOp(parseCanvasMessage({ type: 'editing', id: 't' })!)).toBeUndefined();
    const format = parseCanvasMessage({ kind: 'canvas', type: 'format', id: 't', bold: true, italic: false, underline: true, color: '#ff2d78', range: true });
    expect(format).toStrictEqual({ type: 'format', state: { id: 't', bold: true, italic: false, underline: true, color: '#ff2d78', range: true } });
    expect(parseCanvasMessage({ type: 'format', bold: true })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'format', id: 't', bold: 'yes' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'rect', id: 't', rect: { x: 1, y: 2, w: 3, h: 4 } })).toStrictEqual({ type: 'rect', id: 't', rect: { x: 1, y: 2, w: 3, h: 4 } });
    expect(parseCanvasMessage({ type: 'rect', id: 't', rect: { x: 1 } })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'playing', playing: true })).toStrictEqual({ type: 'playing', playing: true });
    expect(parseCanvasMessage({ type: 'playing' })).toBeUndefined();
    expect(canvasMessageEditOp({ type: 'playing', playing: false })).toBeUndefined();
  });

  it('parses the draw-to-place place and tool messages', () => {
    const box = { left: 300, top: 250, width: 300, height: 150 };
    expect(parseCanvasMessage({ type: 'place', tool: 'box', root: 's1', box })).toStrictEqual({ type: 'place', tool: 'box', root: 's1', box });
    const click = { left: 1202, top: 1000, width: 0, height: 0 };
    // framed as the overlay posts it: the frame's kind stays 'canvas'
    expect(parseCanvasMessage({ kind: 'canvas', type: 'place', tool: 'text', root: 's1', box: click })).toStrictEqual({ type: 'place', tool: 'text', root: 's1', box: click });
    // an arrow's box is its endpoints, not a box
    expect(parseCanvasMessage({ type: 'place', tool: 'arrow', root: 's1', box })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'place', tool: 'script', root: 's1', box })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'place', tool: 'box', root: 's1', box: { ...box, width: Number.NaN } })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'place', tool: 'box', root: 's1', box: { ...box, height: -1 } })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'place', tool: 'box', root: null, box })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'place', tool: 'box', root: 's1' })).toBeUndefined();
    expect(canvasMessageEditOp({ type: 'place', tool: 'box', root: 's1', box })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'tool', tool: null })).toStrictEqual({ type: 'tool', tool: null });
    expect(parseCanvasMessage({ type: 'tool', tool: 'ellipse' })).toStrictEqual({ type: 'tool', tool: 'ellipse' });
    expect(parseCanvasMessage({ type: 'tool', tool: 'bogus' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'tool', kind: 'box' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'refused', id: null, reason: 'no-scene' })).toStrictEqual({ type: 'placeRefused' });
    expect(parseCanvasMessage({ type: 'refused', id: null, reason: 'block-children' })).toBeUndefined();
  });

  it('parses an arrow place with finite endpoints', () => {
    const ends = { x1: 1500, y1: 200, x2: 1200, y2: 300 };
    expect(parseCanvasMessage({ kind: 'canvas', type: 'place', tool: 'arrow', root: 's1', ...ends })).toStrictEqual({ type: 'place', tool: 'arrow', root: 's1', ...ends });
    expect(parseCanvasMessage({ type: 'place', tool: 'arrow', root: 's1', ...ends, x2: Number.POSITIVE_INFINITY })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'place', tool: 'arrow', root: 's1', ...ends, y1: Number.NaN })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'place', tool: 'arrow', root: 's1', ...ends, y2: '300' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'place', tool: 'line', root: 's1', ...ends })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'place', tool: 'box', root: 's1', ...ends })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'tool', tool: 'arrow' })).toStrictEqual({ type: 'tool', tool: 'arrow' });
  });

  it('parses selection, moveMany and resizeMany', () => {
    expect(parseCanvasMessage({ type: 'selection', ids: ['need1', 'need2'] })).toStrictEqual({ type: 'selection', ids: ['need1', 'need2'] });
    expect(parseCanvasMessage({ type: 'selection', ids: [] })).toStrictEqual({ type: 'selection', ids: [] });
    const move = { type: 'moveMany', items: [{ id: 'need1', left: 10, top: 20 }, { id: 'need2', left: 30, top: 40, position: 'relative' }] };
    expect(parseCanvasMessage(move)).toStrictEqual({ type: 'moveMany', items: move.items });
    const resize = { type: 'resizeMany', items: [{ id: 'a', left: 1, top: 2, width: 3, height: 4 }] };
    expect(parseCanvasMessage(resize)).toStrictEqual({ type: 'resizeMany', items: resize.items });
  });

  it('rejects hostile multi-selection payloads', () => {
    const item = (i: number) => ({ id: `o${i}`, left: i, top: i });
    const many = (n: number) => Array.from({ length: n }, (_, i) => item(i));
    expect(parseCanvasMessage({ type: 'selection', ids: many(MAX_CANVAS_ITEMS).map((o) => o.id) })).toBeDefined();
    expect(parseCanvasMessage({ type: 'selection', ids: many(MAX_CANVAS_ITEMS + 1).map((o) => o.id) })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'moveMany', items: [] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'moveMany' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'moveMany', items: [{ id: 'a', left: Number.NaN, top: 0 }] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'moveMany', items: [{ id: 'a', left: Infinity, top: 0 }] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'resizeMany', items: [{ id: 'a', left: 0, top: 0, width: Number.NaN, height: 1 }] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'resizeMany', items: [item(1)] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'moveMany', items: [item(1), item(1)] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'selection', ids: ['a', 'a'] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'moveMany', items: [{ id: 'g1>div.t', left: 0, top: 0 }] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'selection', ids: ['g1>div.t'] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'selection', ids: [''] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'selection', ids: [1] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'moveMany', items: [{ id: 'a', left: '1', top: 0 }] })).toBeUndefined();
    const fixed = { id: 'b', left: 1, top: 2, position: 'fixed' };
    expect(parseCanvasMessage({ type: 'moveMany', items: [{ id: 'a', left: 1, top: 2 }, fixed] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'resizeMany', items: [{ ...fixed, width: 3, height: 4 }] })).toBeUndefined();
  });

  it('maps moveMany and resizeMany to one batch of setStyle', () => {
    const move = parseCanvasMessage({ type: 'moveMany', items: [{ id: 'need1', left: 10, top: 20 }, { id: 'need2', left: 30, top: 40, position: 'relative' }] })!;
    const op = canvasMessageEditOp(move);
    expect(op).toStrictEqual({ op: 'batch', args: { title: 'Move 2 Objects', ops: [
      { op: 'setStyle', args: { id: 'need1', style: { left: 10, top: 20 } } },
      { op: 'setStyle', args: { id: 'need2', style: { left: 30, top: 40, position: 'relative' } } },
    ] } });
    expect(editOpTitle(op!)).toBe('Move 2 Objects');
    const resize = parseCanvasMessage({ type: 'resizeMany', items: [{ id: 'a', left: 1, top: 2, width: 3, height: 4 }, { id: 'b', left: 5, top: 6, width: 7, height: 8 }] })!;
    expect(canvasMessageEditOp(resize)).toStrictEqual({ op: 'batch', args: { title: 'Resize 2 Objects', ops: [
      { op: 'setStyle', args: { id: 'a', style: { left: 1, top: 2, width: 3, height: 4 } } },
      { op: 'setStyle', args: { id: 'b', style: { left: 5, top: 6, width: 7, height: 8 } } },
    ] } });
    expect(canvasMessageEditOp(parseCanvasMessage({ type: 'selection', ids: ['a'] })!)).toBeUndefined();
  });

  it('maps a single item to a plain setStyle', () => {
    const move = parseCanvasMessage({ type: 'moveMany', items: [{ id: 'a', left: 1, top: 2 }] })!;
    expect(canvasMessageEditOp(move)).toStrictEqual({ op: 'setStyle', args: { id: 'a', style: { left: 1, top: 2 } } });
    const resize = parseCanvasMessage({ type: 'resizeMany', items: [{ id: 'a', left: 1, top: 2, width: 3, height: 4 }] })!;
    expect(canvasMessageEditOp(resize)).toStrictEqual({ op: 'setStyle', args: { id: 'a', style: { left: 1, top: 2, width: 3, height: 4 } } });
  });

  it('refuses a move or resize set larger than a batch holds', () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `o${i}`, left: i, top: i, width: 1, height: 1 }));
    const full = parseCanvasMessage({ type: 'moveMany', items: items(MAX_BATCH_OPS) })!;
    expect(canvasMessageEditOp(full)).toMatchObject({ op: 'batch', args: { title: `Move ${MAX_BATCH_OPS} Objects` } });
    expect(parseCanvasMessage({ type: 'moveMany', items: items(MAX_BATCH_OPS + 1) })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'resizeMany', items: items(MAX_BATCH_OPS + 1) })).toBeUndefined();
  });

  it('parses rotate: a finite angle within 360 or null, on an id or an address', () => {
    expect(parseCanvasMessage({ type: 'rotate', id: 'need3', rotate: 45 })).toStrictEqual({ type: 'rotate', id: 'need3', rotate: 45 });
    expect(parseCanvasMessage({ type: 'rotate', id: 'need3', rotate: -360 })).toStrictEqual({ type: 'rotate', id: 'need3', rotate: -360 });
    expect(parseCanvasMessage({ type: 'rotate', id: 'need3', rotate: null })).toStrictEqual({ type: 'rotate', id: 'need3', rotate: null });
    for (const rotate of [361, -400, Number.NaN, Infinity, '45', '45deg', undefined]) {
      expect(parseCanvasMessage({ type: 'rotate', id: 'need3', rotate })).toBeUndefined();
    }
    expect(parseCanvasMessage({ type: 'rotate', rotate: 45 })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'rotate', id: '', rotate: 45 })).toBeUndefined();
    // an id-less object is turned by its address, as a move is (the sidecar gives it an id)
    expect(parseCanvasMessage({ type: 'rotate', id: 'card>div.t', rotate: 45 })).toStrictEqual({ type: 'rotate', id: 'card>div.t', rotate: 45 });
  });

  it('maps rotate to setStyle rotate, titled Rotate', () => {
    const op = canvasMessageEditOp(parseCanvasMessage({ type: 'rotate', id: 'need3', rotate: 45 })!);
    expect(op).toStrictEqual({ op: 'setStyle', args: { id: 'need3', style: { rotate: 45 } } });
    expect(editOpTitle(op!)).toBe('Rotate');
    expect(canvasMessageEditOp({ type: 'rotate', id: 'need3', rotate: null }))
      .toStrictEqual({ op: 'setStyle', args: { id: 'need3', style: { rotate: null } } });
  });

  it('parses rotateMany and refuses hostile rotate sets', () => {
    const rotate = { type: 'rotateMany', items: [{ id: 'need1', left: 600, top: 0, rotate: 90 }, { id: 'need2', left: 200, top: 500, rotate: null, position: 'relative' }] };
    expect(parseCanvasMessage(rotate)).toStrictEqual({ type: 'rotateMany', items: rotate.items });
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `o${i}`, left: i, top: i, rotate: 15 }));
    expect(parseCanvasMessage({ type: 'rotateMany', items: items(MAX_BATCH_OPS) })).toBeDefined();
    expect(parseCanvasMessage({ type: 'rotateMany', items: items(MAX_BATCH_OPS + 1) })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'rotateMany', items: [] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'rotateMany', items: [{ id: 'a', left: 0, top: 0 }] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'rotateMany', items: [{ id: 'a', left: 0, top: 0, rotate: Number.NaN }] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'rotateMany', items: [{ id: 'a', left: Infinity, top: 0, rotate: 0 }] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'rotateMany', items: [{ id: 'a', left: 0, top: 0, rotate: 361 }] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'rotateMany', items: [{ id: 'a', left: 0, top: 0, rotate: '90deg' }] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'rotateMany', items: [{ id: 'g1>div.t', left: 0, top: 0, rotate: 0 }] })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'rotateMany', items: [items(1)[0], items(1)[0]] })).toBeUndefined();
  });

  it('maps rotateMany to one batch of setStyle {left, top, rotate} titled Rotate', () => {
    const rotate = parseCanvasMessage({ type: 'rotateMany', items: [{ id: 'need1', left: 600, top: 0, rotate: 90 }, { id: 'need2', left: 200, top: 500, rotate: null, position: 'relative' }] })!;
    const op = canvasMessageEditOp(rotate);
    expect(op).toStrictEqual({ op: 'batch', args: { title: 'Rotate 2 Objects', ops: [
      { op: 'setStyle', args: { id: 'need1', style: { left: 600, top: 0, rotate: 90 } } },
      { op: 'setStyle', args: { id: 'need2', style: { left: 200, top: 500, rotate: null, position: 'relative' } } },
    ] } });
    expect(editOpTitle(op!)).toBe('Rotate 2 Objects');
  });

  it('titles a one member rotateMany Rotate, not Move', () => {
    const op = canvasMessageEditOp(parseCanvasMessage({ type: 'rotateMany', items: [{ id: 'a', left: 1, top: 2, rotate: 30 }] })!);
    expect(op).toStrictEqual({ op: 'batch', args: { title: 'Rotate', ops: [{ op: 'setStyle', args: { id: 'a', style: { left: 1, top: 2, rotate: 30 } } }] } });
    expect(editOpTitle(op!)).toBe('Rotate');
    expect(canvasMessageEditOp(parseCanvasMessage({ type: 'moveMany', items: [{ id: 'a', left: 1, top: 2 }] })!)).toStrictEqual({ op: 'setStyle', args: { id: 'a', style: { left: 1, top: 2 } } });
  });

  it('keeps a one member moveMany or resizeMany a plain setStyle (only rotateMany wraps)', () => {
    const resize = parseCanvasMessage({ type: 'resizeMany', items: [{ id: 'a', left: 1, top: 2, width: 3, height: 4 }] })!;
    expect(canvasMessageEditOp(resize)).toStrictEqual({ op: 'setStyle', args: { id: 'a', style: { left: 1, top: 2, width: 3, height: 4 } } });
    const rotateOnly = parseCanvasMessage({ type: 'rotateMany', items: [{ id: 'a', left: 1, top: 2, rotate: 0 }] })!;
    expect(canvasMessageEditOp(rotateOnly)?.op).toBe('batch');
  });

  it('titles plural edits', () => {
    expect(pluralTitle('Move', 2)).toBe('Move 2 Objects');
    expect(pluralTitle('Resize', 12)).toBe('Resize 12 Objects');
    expect(pluralTitle('Move', 1)).toBe('Move');
  });

  it('parses preview messages and drops malformed ones', () => {
    expect(parseCanvasMessage({ kind: 'canvas', type: 'preview', state: 'playing' })).toStrictEqual({ type: 'preview', state: 'playing' });
    expect(parseCanvasMessage({ type: 'preview', state: 'stopped', extra: 1 })).toStrictEqual({ type: 'preview', state: 'stopped' });
    expect(parseCanvasMessage({ type: 'preview', state: 'paused' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'preview', state: true })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'preview' })).toBeUndefined();
    expect(canvasMessageEditOp({ type: 'preview', state: 'stopped' })).toBeUndefined();
  });

  it('names the format commands', () => {
    expect(canvasCommand({ kind: 'fontSize', value: 72 })).toBe('fontSize');
    expect(canvasCommandValue({ kind: 'fontSize', value: 72 })).toBe(72);
    expect(canvasCommand({ kind: 'bold' })).toBe('bold');
    expect(canvasCommandValue({ kind: 'bold' })).toBeUndefined();
    expect(canvasCommandValue({ kind: 'italic' })).toBeUndefined();
    expect(canvasCommandValue({ kind: 'underline' })).toBeUndefined();
    expect(canvasCommandValue({ kind: 'color', value: '#fff' })).toBe('#fff');
    expect(canvasCommand({ kind: 'align', value: 'left' })).toBe('align');
    expect(canvasCommand({ kind: 'fontFamily', value: 'x' })).toBe('fontFamily');
    expect(canvasCommand({ kind: 'italic' })).toBe('italic');
    expect(canvasCommand({ kind: 'underline' })).toBe('underline');
    expect(canvasCommand({ kind: 'color', value: '#fff' })).toBe('color');
  });
});
