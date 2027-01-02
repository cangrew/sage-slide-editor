import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { styleArgsPx } from '../src/edit-protocol.ts';
import {
  BeatOps, CANVAS_MAX_HTML, CANVAS_MAX_KEY, canvasCommand, canvasCommandValue, canvasMessageEditOp, canvasMessageNeedsReload, canvasObject,
  canvasRefusalStatus, describeCanvasObject, InspectorFormat, parseCanvasMessage, parseCanvasStack, SpineSnapshot,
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
    expect(parseCanvasMessage({ type: 'refused', id: 'blk' })).toStrictEqual({ type: 'refused', id: 'blk', reason: 'other' });
    expect(parseCanvasMessage({ type: 'refused' })).toBeUndefined();
    const del = parseCanvasMessage({ type: 'delete', id: 'b' })!;
    expect(del).toStrictEqual({ type: 'delete', id: 'b' });
    expect(canvasMessageEditOp(del)).toBeUndefined();
    expect(parseCanvasMessage({ type: 'delete' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'move', id: 'a' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'resize', id: 'a', left: 1 })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'text', id: 'a' })).toBeUndefined();
    expect(parseCanvasMessage({ kind: 'ready' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'nope' })).toBeUndefined();
    expect(parseCanvasMessage(null)).toBeUndefined();
    expect(parseCanvasMessage([1])).toBeUndefined();
    expect(canvasMessageNeedsReload(move)).toBe(false);
  });

  it('parses a select with and without svg info, and drops an oversized or malformed svg block', () => {
    const select = { type: 'select', id: 'dia>svg>g>rect', tag: 'rect', left: 0, top: 0, width: 160, height: 80, fontSize: 16, movable: false, editable: false, html: null, src: null, scope: 'dia>svg' };
    const svg = {
      kind: 'rect', attrs: { x: '0', y: '0', width: '40', height: '20', fill: '#c33' },
      paint: { fill: '#cc3333', stroke: 'none', strokeWidth: 1, dash: 'none', cap: 'butt' },
      truncated: false, axisAligned: true, textEditable: false, connector: null,
    };
    const base = canvasObject({ id: 'dia>svg>g>rect', tag: 'rect', width: 160, height: 80, movable: false });
    expect(parseCanvasMessage(select)).toStrictEqual({ type: 'select', object: base });
    expect(parseCanvasMessage({ ...select, svg })).toStrictEqual({ type: 'select', object: { ...base, svg } });
    expect(parseCanvasMessage({ ...select, svg: null })).toStrictEqual({ type: 'select', object: base });
    const manyAttrs = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`data-a${i}`, 'x']));
    for (const bad of [
      { ...svg, attrs: manyAttrs },
      { ...svg, attrs: { d: 'M 0 0 '.repeat(1000) } },
      { ...svg, attrs: { ['x'.repeat(65)]: '1' } },
      { ...svg, kind: 'k'.repeat(33) },
      { ...svg, paint: { ...svg.paint, fill: 'f'.repeat(257) } },
      { ...svg, axisAligned: 'yes' },
      { ...svg, truncated: 'no' },
      { ...svg, paint: { ...svg.paint, strokeWidth: true } },
      { ...svg, attrs: Object.fromEntries(Array.from({ length: 100000 }, (_, i) => [`a${i}`, 'x'])) },
      { ...svg, attrs: ['x'] },
      'rect',
    ]) {
      expect(parseCanvasMessage({ ...select, svg: bad })).toStrictEqual({ type: 'select', object: base });
    }
    const percent = { ...svg, paint: { ...svg.paint, strokeWidth: '10%' } };
    expect(parseCanvasMessage({ ...select, svg: percent })).toStrictEqual({ type: 'select', object: { ...base, svg: percent } });
    const full = parseCanvasMessage({ ...select, svg: { ...svg, attrs: Object.fromEntries(Object.entries(manyAttrs).slice(0, 32)) } });
    expect(full?.type === 'select' && Object.keys(full.object?.svg?.attrs ?? {}).length).toBe(32);
  });

  it('parses the refusal reason, and words a status for each', () => {
    for (const reason of ['block-children', 'svg-text-parts', 'svg-text-rotated'] as const) {
      expect(parseCanvasMessage({ type: 'refused', id: 't', reason })).toStrictEqual({ type: 'refused', id: 't', reason });
    }
    expect(parseCanvasMessage({ type: 'refused', id: 't', reason: 'toString' })).toStrictEqual({ type: 'refused', id: 't', reason: 'other' });
    expect(parseCanvasMessage({ type: 'refused', id: 't', reason: 7 })).toStrictEqual({ type: 'refused', id: 't', reason: 'other' });
    expect(canvasRefusalStatus('blk', 'block-children')).toMatch(/^#blk holds other blocks/);
    expect(canvasRefusalStatus('dia>svg>text', 'svg-text-parts')).toMatch(/^text in #dia holds tspan parts/);
    expect(canvasRefusalStatus('rt', 'svg-text-rotated')).toMatch(/^#rt is rotated.*Content field/);
    expect(canvasRefusalStatus('x', 'other')).toBe('#x cannot be edited in place.');
  });

  it('drops an oversized or malformed text message, and an oversized key in any message', () => {
    const ok = { type: 'text', id: 'k'.repeat(CANVAS_MAX_KEY), html: 'h'.repeat(CANVAS_MAX_HTML) };
    expect(parseCanvasMessage(ok)).toStrictEqual({ ...ok, rebind: false });
    expect(parseCanvasMessage({ ...ok, id: 'k'.repeat(CANVAS_MAX_KEY + 1) })).toBeUndefined();
    expect(parseCanvasMessage({ ...ok, html: 'h'.repeat(CANVAS_MAX_HTML + 1) })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'text', id: 'a', html: 7 })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'text', id: ['a'], html: 'x' })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'move', id: 'k'.repeat(CANVAS_MAX_KEY + 1), left: 1, top: 2 })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'move', id: 'a', left: Infinity, top: 2 })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'move', id: 'a', left: 1, top: 2, position: 'x'.repeat(CANVAS_MAX_KEY + 1) })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'resize', id: 'a', left: 1, top: 2, width: 3, height: 4, position: 7 })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'select', id: 'k'.repeat(CANVAS_MAX_KEY + 1), tag: 'div', left: 0, top: 0, width: 1, height: 1, fontSize: 16, movable: true, editable: false })).toBeUndefined();
    expect(parseCanvasMessage({ type: 'select', id: 'a', tag: 'div', left: 0, top: 0, width: 1, height: Infinity, fontSize: 16, movable: true, editable: false })).toBeUndefined();
  });

  it('keeps an SVG text part\'s shown text, and drops an svg block whose text is oversized', () => {
    const select = { type: 'select', id: 't', tag: 'text', left: 0, top: 0, width: 1, height: 1, fontSize: 8, movable: false, editable: false };
    const svg = {
      kind: 'text', attrs: { x: '5', y: '40' }, paint: { fill: '#000000', stroke: 'none', strokeWidth: 1, dash: 'none', cap: 'butt' },
      truncated: false, axisAligned: true, textEditable: true, connector: null, text: 'patch', anchor: 'middle',
    };
    const base = canvasObject({ id: 't', tag: 'text', width: 1, height: 1, fontSize: 8, movable: false });
    expect(parseCanvasMessage({ ...select, svg })).toStrictEqual({ type: 'select', object: { ...base, svg } });
    expect(parseCanvasMessage({ ...select, svg: { ...svg, text: 'x'.repeat(4097) } })).toStrictEqual({ type: 'select', object: base });
    expect(parseCanvasMessage({ ...select, svg: { ...svg, text: 1 } })).toStrictEqual({ type: 'select', object: base });
    expect(parseCanvasMessage({ ...select, svg: { ...svg, anchor: 'x'.repeat(33) } })).toStrictEqual({ type: 'select', object: base });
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
