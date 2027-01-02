import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkBuildStep } from '../../core/src/builds.ts';
import {
  addStep, copyAnimations, entranceOf, exitOf, moveStep, moveToBeat, removeExit, removeStep, replacePreset, rowsForBeat, rowsForElement,
  setParams, setStart, setTiming, timelineFor,
} from '../src/animation-model.ts';
import { cuesResultSchema, type Cue, type CuesResult } from '../src/cues-protocol.ts';
import { lowerStep, resolveAnchors } from '../../core/src/builds.ts';
import { SpineSnapshot } from '../src/inspector.ts';
import { fixtureJSON, rpcDir } from './support/fixtures.ts';

const spine = (presets: Record<string, unknown>, beats: Record<string, readonly unknown[]>) =>
  new SpineSnapshot([{
    id: 'a', label: 'A',
    beats: Object.entries(beats).map(([id, builds]) => ({ id, label: id, builds })),
  }], presets);

const jsCue = (over: Partial<Cue>): Cue => ({
  beat: 'a.x', origin: 'js', method: 'in', sel: '#p', key: { method: 'in', sel: '#p', nth: 0, text: "B.in('#p')" },
  file: 'beats/a.js', range: [0, 10], count: 1, calls: 1, start: 0, end: 1, targets: ['#p'],
  lock: null, editable: ['t', 'method'], opts: {}, t: 0, dur: 1, opacity: true, ...over,
});
const cuesOf = (...cues: Cue[]): CuesResult => ({ cues, digests: {} });

describe('rowsForBeat', () => {
  it('merges build and JS rows in start order', () => {
    const s = spine({}, { x: [{ sel: '#p', effect: 'out', t: 2 }, { sel: '#q', effect: 'show', t: 0.5 }] });
    const rows = rowsForBeat(s, cuesOf(jsCue({ start: 1 }), jsCue({ start: 0, method: 'anim' })), 'a.x');
    expect(rows.map((r) => [r.origin, r.label, r.start])).toStrictEqual([
      ['js', 'anim', 0], ['build', 'Appear', 0.5], ['js', 'in', 1], ['build', 'Disappear', 2],
    ]);
  });

  it('takes a build start from its build cue and puts unknown starts last', () => {
    const s = spine({}, { x: [{ sel: '#p', effect: 'in', start: 'after', t: 0 }, { sel: '#q', effect: 'in', start: 'with', t: 0 }] });
    const { key, file, range, ...js } = jsCue({ origin: 'build', start: 3 });
    void [key, file, range];
    const buildCue: Cue = { ...js, build: 0 };
    const rows = rowsForBeat(s, cuesOf(buildCue), 'a.x');
    expect(rows.map((r) => [r.origin, r.start, r.origin === 'build' ? r.index : -1])).toStrictEqual([['build', 3, 0], ['build', null, 1]]);
  });

  it('labels preset rows from the resolved catalog and flags unknown presets and invalid steps', () => {
    const s = spine({ nope: 5, fade: 'oops' }, { x: [
      { sel: '#p', preset: 'glow', t: 0 }, { sel: '#p', preset: 'fade', t: 1 }, { sel: '#p', preset: 'nope', t: 2 },
      { sel: '#p', effect: 'fade', t: 3 }, { sel: '#p', preset: 7, t: 4 }, 7,
    ] });
    const rows = rowsForBeat(s, cuesOf(), 'a.x', new Map([['glow', 'emphasis'], ['fade', 'entrance']]));
    expect(rows.map((r) => r.origin === 'build' && [r.label, r.index, r.category, r.unknownPreset, r.invalid])).toStrictEqual([
      ['glow', 0, 'emphasis', false, false], ['fade', 1, 'entrance', false, false], ['nope', 2, undefined, true, false],
      ['fade', 3, undefined, false, true], ['Invalid step', 4, undefined, false, true], ['Invalid step', 5, undefined, false, true],
    ]);
  });

  it('keeps a JS entrance editable only when every option is a build effect option', () => {
    const cues = cuesOf(jsCue({ opts: { dur: 1, y: 4 } }), jsCue({ opts: { op: 0.5 } }), jsCue({ method: 'show', opts: { op: 0.4 } }));
    const rows = rowsForBeat(spine({}, { x: [] }), cues, 'a.x');
    expect(rows.map((r) => r.origin === 'js' && r.editable)).toStrictEqual([true, false, false]);
  });

  it('marks the cues fixture JS rows locked or editable', () => {
    const result = cuesResultSchema.parse((fixtureJSON('talk.cues.response.json', join(rpcDir, 'motion')) as { result: unknown }).result);
    const s = new SpineSnapshot([{ id: 'tools', label: 'T', beats: [{ id: 'rr', label: 'RR' }] }]);
    const rows = rowsForBeat(s, result, 'tools.rr').flatMap((r) => (r.origin === 'js' ? [r] : []));
    const helper = rows.find((r) => r.method === 'B.lib.tools.tool')!;
    expect([helper.lock, helper.editable]).toStrictEqual(['helper', false]);
    const eye = rows.find((r) => r.sel === '#c5-eye')!;
    expect([eye.lock, eye.editable, eye.label]).toStrictEqual([null, true, 'in']);
    expect(rows.find((r) => r.sel === '#gl')!.editable).toBe(false);
    expect(rows.map((r) => r.start)).toStrictEqual([...rows.map((r) => r.start)].sort((a, b) => a! - b!));
  });
});

describe('rowsForElement', () => {
  const s = spine({}, {
    x: [{ sel: '#p', effect: 'in', t: 0 }, { sel: '#p .w', effect: 'in', t: 0 }, { sel: '#q', effect: 'in', t: 0 }],
    y: [{ sel: '#p', effect: 'out', t: 1 }],
  });

  it('collects the element rows across beats in talk order', () => {
    const rows = rowsForElement(s, cuesOf(jsCue({ beat: 'a.y', start: 0 }), jsCue({ sel: '#q', targets: ['#q'] })), 'p');
    expect(rows.map((r) => [r.beat, r.origin, r.label])).toStrictEqual([
      ['a.x', 'build', 'Appear'], ['a.y', 'js', 'in'], ['a.y', 'build', 'Disappear'],
    ]);
  });

  it("does not match '#id .w' or a sub-element target", () => {
    const rows = rowsForElement(s, cuesOf(jsCue({ targets: ['#p/1'], sel: '#p .w' })), 'p');
    expect(rows.filter((r) => r.beat === 'a.x').map((r) => r.origin === 'build' && r.index)).toStrictEqual([0]);
  });

  it('matches a JS row that did not run by its sel', () => {
    const cue = jsCue({ sel: '#p', targets: [], lock: 'conditional', start: null });
    expect(rowsForElement(spine({}, { x: [] }), cuesOf(cue), 'p').map((r) => r.origin === 'js' && r.lock)).toStrictEqual(['conditional']);
  });

  it('matches a list selector build step and JS row alike through their cue targets', () => {
    const list = spine({}, { x: [{ sel: '#p, #q', effect: 'in', t: 0 }] });
    const { key, file, range, ...js } = jsCue({ origin: 'build', sel: '#p, #q', targets: ['#p', '#q'] });
    void [key, file, range];
    const cues = cuesOf({ ...js, build: 0 }, jsCue({ sel: '#p, #q', targets: ['#p', '#q'], start: 1 }));
    expect(rowsForElement(list, cues, 'q').map((r) => r.origin)).toStrictEqual(['build', 'js']);
    expect(rowsForElement(list, cuesOf(), 'q')).toStrictEqual([]);
  });
});

describe('edit transforms', () => {
  const known = new Map([['fly-in', 'entrance'], ['fade-out', 'exit'], ['pulse', 'emphasis']] as const);
  const frozen = <T>(v: T): T => {
    if (v && typeof v === 'object') Object.values(v).forEach(frozen);
    return Object.freeze(v);
  };
  const builds = () => frozen([
    { sel: '#p', effect: 'in', t: 0.5 },
    { sel: '#q', preset: 'pulse', start: 'after', t: 0, params: { n: 2 } },
    { sel: '#p', preset: 'fade-out', start: 'with', t: 1 },
  ]);

  it('never mutates its input and returns plain JSON', () => {
    const b = builds();
    const copy = structuredClone(b);
    const outs = [
      addStep(b, { sel: '#r', effect: 'show' }), removeStep(b, 0), moveStep(b, 2, 0), setStart(b, 1, 'beat'),
      setTiming(b, 0, { t: 2, dur: 1 }), setParams(b, 1, { n: 3 }), replacePreset(b, 0, 'fly-in'),
      moveToBeat(b, frozen([]), 0).from, removeExit(b, '#p', known),
    ];
    expect(b).toStrictEqual(copy);
    for (const out of outs) expect(JSON.parse(JSON.stringify(out))).toStrictEqual(out);
  });

  it('defaults the start mode: beat at t 0 for a first step, after previous otherwise', () => {
    expect(addStep([], { sel: '#r', effect: 'show' })).toStrictEqual([{ sel: '#r', effect: 'show', start: 'beat', t: 0 }]);
    expect(addStep(builds(), { sel: '#r', effect: 'show' })[3]).toStrictEqual({ sel: '#r', effect: 'show', start: 'after', t: 0 });
    expect(addStep(builds(), { sel: '#r', effect: 'show', start: 'with', t: 2 }, 1)[1]).toStrictEqual({ sel: '#r', effect: 'show', start: 'with', t: 2 });
    expect(setStart(builds(), 2, 'beat')[2]).toMatchObject({ start: 'beat', t: 1 });
    expect(() => removeStep(builds(), 3)).toThrow(RangeError);
  });

  it('clamps timing and numeric params', () => {
    expect(setTiming(builds(), 0, { t: -1, dur: 99 })[0]).toStrictEqual({ sel: '#p', effect: 'in', t: 0, dur: 60 });
    expect(setTiming(builds(), 0, { dur: null })[0]).toStrictEqual({ sel: '#p', effect: 'in', t: 0.5 });
    const defs = { n: { type: 'number', label: 'N', default: 1, min: 1, max: 5 }, c: { type: 'color', label: 'C', default: 'red' } } as const;
    expect(setParams(builds(), 1, { n: 9, c: 'blue' }, defs)[1]).toMatchObject({ params: { n: 5, c: 'blue' } });
    expect(setParams(builds(), 1, { n: -4 }, defs)[1]).toMatchObject({ params: { n: 1 } });
    expect(setParams(builds(), 1, { n: null })[1]).not.toHaveProperty('params.n');
  });

  it('rejects non-finite numbers, invalid rows and a preset dur of 0, and keeps key order and empty params out', () => {
    expect(() => setTiming(builds(), 0, { t: NaN })).toThrow(RangeError);
    expect(() => setParams(builds(), 1, { n: Infinity })).toThrow(RangeError);
    expect(() => setTiming(['junk'], 0, { t: 1 })).toThrow(RangeError);
    expect(setTiming(builds(), 1, { dur: 0 })[1]).not.toHaveProperty('dur');
    expect(Object.keys(setTiming(frozen([{ sel: '#p', effect: 'in', dur: 2, x: 40, t: 0.5 }]), 0, { t: 1 })[0] as object)).toStrictEqual(['sel', 'effect', 'dur', 'x', 't']);
    expect(setParams(frozen([{ sel: '#p', preset: 'x', t: 0 }]), 0, { n: null })).toStrictEqual([{ sel: '#p', preset: 'x', t: 0 }]);
  });

  it('resets a with step that becomes the first row to the beat', () => {
    expect(removeStep(removeStep(builds(), 0), 0)).toStrictEqual([{ sel: '#p', preset: 'fade-out', start: 'beat', t: 1 }]);
    expect(moveStep(builds(), 2, 0)[0]).toMatchObject({ preset: 'fade-out', start: 'beat', t: 1 });
    expect(moveStep(builds(), 0, 1)[0]).toMatchObject({ preset: 'pulse', start: 'after' });
    expect(removeStep([{ sel: '#a', effect: 'in', t: 0 }, { sel: '#b', effect: 'in', start: 'with' }], 0)).toStrictEqual([{ sel: '#b', effect: 'in', start: 'beat', t: 0 }]);
    expect(setStart(builds(), 0, 'with')[0]).toMatchObject({ start: 'beat' });
  });

  it('replaces a preset, dropping the effect options and the old params', () => {
    const b = frozen([{ sel: '#p', effect: 'in', t: 0.5, dur: 2, x: 40, start: 'after' }]);
    expect(replacePreset(b, 0, 'fly-in', { direction: 'left' })).toStrictEqual([
      { sel: '#p', t: 0.5, dur: 2, start: 'after', preset: 'fly-in', params: { direction: 'left' } },
    ]);
    expect(replacePreset(builds(), 1, 'fly-in')[1]).toStrictEqual({ sel: '#q', preset: 'fly-in', start: 'after', t: 0 });
  });

  it('moveToBeat takes a step out of one beat and appends it to another as it is', () => {
    const to = frozen([{ sel: '#z', effect: 'in', t: 0 }]);
    expect(moveToBeat(builds(), to, 0)).toStrictEqual({
      from: [{ sel: '#q', preset: 'pulse', start: 'after', t: 0, params: { n: 2 } }, { sel: '#p', preset: 'fade-out', start: 'with', t: 1 }],
      to: [{ sel: '#z', effect: 'in', t: 0 }, { sel: '#p', effect: 'in', t: 0.5 }],
    });
    expect(moveToBeat(builds(), [], 2).to).toStrictEqual([{ sel: '#p', preset: 'fade-out', start: 'beat', t: 1 }]);
  });

  it('finds the entrance and exit of an element, and removeExit keeps the entrance', () => {
    expect([entranceOf(builds(), '#p', known), exitOf(builds(), '#p', known), entranceOf(builds(), '#q', known)]).toStrictEqual([0, 2, -1]);
    expect(exitOf(frozen([{ sel: '#p', effect: 'hide', t: 0 }]), '#p', known)).toBe(0);
    expect(removeExit(builds(), '#p', known)).toStrictEqual([builds()[0], builds()[1]]);
    expect(removeExit(builds(), '#q', known)).toStrictEqual(builds());
  });
});

describe('timelineFor', () => {
  const buildCue = (build: number, start: number, end: number): Cue => {
    const { key, file, range, ...js } = jsCue({ origin: 'build', start, end });
    void [key, file, range];
    return { ...js, build };
  };
  const bars = (s: SpineSnapshot, cues: CuesResult, withCues: boolean) =>
    timelineFor('a.x', rowsForBeat(s, cues, 'a.x', new Map([['glow', 'emphasis']])), withCues ? cues : undefined).bars
      .map((b) => [b.row.origin === 'build' ? b.row.index : b.row.label, b.start, b.end, b.exact, b.locked]);

  it('approximates chains and overlaps from the step anchors', () => {
    const s = spine({}, { x: [
      { sel: '#p', effect: 'in', t: 0.5 }, { sel: '#q', effect: 'in', start: 'with', t: 0.25, dur: 2 },
      { sel: '#r', effect: 'out', start: 'after', t: 0, dur: 0.5 }, { sel: '#s', effect: 'show', start: 'after', t: 0.75, dur: 3 },
      { sel: '#t', preset: 'glow', t: 0 },
    ] });
    expect(bars(s, cuesOf(), false)).toStrictEqual([
      [4, 0, 1, false, false], [0, 0.5, 1.5, false, false], [1, 0.75, 2.75, false, false],
      [2, 2.75, 3.25, false, false], [3, 4, 4.01, false, false],
    ]);
  });

  it('skips a step core drops, so it neither gets a bar nor moves the next anchor', () => {
    const s = spine({}, { x: [
      { sel: '#p', effect: 'in', t: 0 }, { sel: '#q', effect: 'bogus', start: 'after', t: 0 },
      { sel: '#r', preset: 'nope', start: 'after', t: 0 }, { sel: '#s', effect: 'in', start: 'after', t: 0 },
    ] });
    expect(bars(s, cuesOf(), false)).toStrictEqual([[0, 0, 1, false, false], [3, 1, 2, false, false]]);
  });

  it('drops a step checkBuildStep rejects, as the recorder does', () => {
    const s = spine({}, { x: [
      { sel: '#p', effect: 'in' }, { sel: '#q', effect: 'in', start: 'after', t: 0 },
      { sel: '#r', effect: 'in', t: -5, dur: 999 }, { sel: '#s', effect: 'in', preset: 'glow', t: 0 },
      { sel: '#u', effect: 'in', start: 'later', t: 0 }, { sel: '#v', effect: 'in', t: 0, ease: 'wobbly' },
      { sel: '#w', effect: 'in', t: 0, repeat: 1.5 }, { sel: '#y', effect: 'in', t: 0, x: 'far' },
    ] });
    const timeline = timelineFor('a.x', rowsForBeat(s, cuesOf(), 'a.x', new Map([['glow', 'emphasis']])));
    expect(timeline.bars.map((b) => [b.row.origin === 'build' && b.row.index, b.start, b.end])).toStrictEqual([[1, 0, 1]]);
    expect(timeline.end).toBe(1);
  });

  it('extends a staggered step by its recorded target count before chaining after it', () => {
    const s = spine({}, { x: [{ sel: '.item', effect: 'in', t: 0, stagger: 0.2 }, { sel: '#q', effect: 'in', start: 'after', t: 0 }] });
    const targets = ['#a', '#b', '#c', '#d', '#e'];
    const cues = cuesOf({ ...buildCue(0, 0, 1.8), sel: '.item', targets });
    expect(bars(s, cues, false)).toStrictEqual([[0, 0, 1.8, false, false], [1, 1.8, 2.8, false, false]]);
  });

  it('anchors a first after step at the end of the JS rows', () => {
    const s = spine({}, { x: [{ sel: '#p', effect: 'in', start: 'after', t: 0 }] });
    expect(bars(s, cuesOf(jsCue({ start: 0, end: 2 })), false)).toStrictEqual([['in', 0, 2, true, true], [0, 2, 3, false, false]]);
  });

  it('draws exact bars from the build and JS cues and approximates a step that did not run', () => {
    const s = spine({}, { x: [{ sel: '#p', effect: 'in', t: 0 }, { sel: '#q', effect: 'in', start: 'after', t: 0.5 }] });
    const cues = cuesOf(buildCue(0, 0.25, 1.75), jsCue({ start: 0.1, end: 0.4 }));
    expect(bars(s, cues, true)).toStrictEqual([['in', 0.1, 0.4, true, true], [0, 0.25, 1.75, true, false], [1, 2.25, 3.25, false, false]]);
    expect(timelineFor('a.x', rowsForBeat(s, cues, 'a.x'), cues).end).toBe(3.25);
  });

  it('keeps a recorded preset step the app cannot resolve and chains the next step after it', () => {
    const s = spine({}, { x: [{ sel: '#p', preset: 'glow', t: 0 }, { sel: '#q', effect: 'in', start: 'after', t: 0 }] });
    const cues = cuesOf(buildCue(0, 0.5, 2));
    expect(timelineFor('a.x', rowsForBeat(s, cues, 'a.x'), cues).bars.map((b) => [b.start, b.end, b.exact]))
      .toStrictEqual([[0.5, 2, true], [2, 3, false]]);
  });

  it('chains after a recorded step that matched nothing at its start plus its dur', () => {
    const s = spine({}, { x: [{ sel: '#missing', effect: 'in', t: 0 }, { sel: '#q', effect: 'in', start: 'after', t: 0 }] });
    const cues = cuesOf({ ...buildCue(0, 0, 0), targets: [] });
    expect(bars(s, cues, true)).toStrictEqual([[0, 0, 0, true, false], [1, 1, 2, false, false]]);
  });

  it('leaves a JS call that matched nothing out of jsEnd, unless it is a set or tween', () => {
    const s = spine({}, { x: [{ sel: '#p', effect: 'in', start: 'after', t: 0 }] });
    const after = (cue: Cue) => bars(s, cuesOf(cue), true).find((b) => b[0] === 0);
    expect(after(jsCue({ start: 3, end: 3, targets: [] }))).toStrictEqual([0, 0, 1, false, false]);
    expect(after(jsCue({ method: 'set', start: 3, end: 3, targets: [] }))).toStrictEqual([0, 3, 4, false, false]);
  });

  it("keeps a preset step with dur 0, which core plays for the preset's own dur", () => {
    const s = spine({}, { x: [{ sel: '#p', preset: 'glow', t: 0, dur: 0 }, { sel: '#q', effect: 'in', start: 'after', t: 0 }] });
    expect(bars(s, cuesOf(), false)).toStrictEqual([[0, 0, 1, false, false], [1, 1, 2, false, false]]);
  });

  it('drops a preset step whose params is not an object, as lowerPresetStep does', () => {
    const s = spine({}, { x: [{ sel: '#p', preset: 'glow', t: 0, params: 5 }, { sel: '#q', effect: 'in', start: 'after', t: 0 }] });
    expect(bars(s, cuesOf(), false)).toStrictEqual([[1, 0, 1, false, false]]);
  });

  it('ignores a step-level stagger on a preset step, as core does', () => {
    const s = spine({}, { x: [{ sel: '.i', preset: 'glow', t: 0, stagger: 0.5 }, { sel: '#q', effect: 'in', start: 'after', t: 0 }] });
    const cues = cuesOf({ ...buildCue(0, 0, 1), sel: '.i', targets: ['#a', '#b', '#c', '#d', '#e'] });
    expect(bars(s, cues, false)).toStrictEqual([[0, 0, 1, false, false], [1, 1, 2, false, false]]);
  });

  it("keeps a bar exactly when core's checkBuildStep accepts the step", () => {
    const steps = [
      {}, { t: 0 }, { t: -5 }, { t: 0, dur: 999 }, { t: 0, dur: 60 }, { t: 0, preset: 'glow' }, { start: 'later', t: 0 },
      { start: 'after' }, { t: 0, ease: 'wobbly' }, { t: 0, ease: 'cubic-bezier(0, .5, 1, 1)' }, { t: 0, ease: 'steps(3, jump-end)' },
      { t: 0, repeat: 1.5 }, { t: 0, repeat: 2 }, { t: 0, x: 'far' }, { t: 0, x: -4, stagger: 0.1 },
    ].map((over) => ({ sel: '#p', effect: 'in', ...over }));
    const kept = steps.map((step) => bars(spine({}, { x: [step] }), cuesOf(), false).length === 1);
    expect(kept).toStrictEqual(steps.map((step) => checkBuildStep(step).errors.length === 0));
  });

  it('handles a beat with very many steps without overflowing the stack', () => {
    const many = Array.from({ length: 200_000 }, () => ({ sel: '#p', effect: 'in', start: 'after', t: 0 }));
    expect(timelineFor('a.x', rowsForBeat(spine({}, { x: many }), cuesOf(), 'a.x')).end).toBe(200_000);
  });

  it('locks every JS row and leaves a JS row that did not run without a bar', () => {
    const s = spine({}, { x: [] });
    const cues = cuesOf(jsCue({ start: 1, end: 2 }), jsCue({ lock: 'helper', start: 0, end: 3 }), jsCue({ start: null, end: null }));
    const timeline = timelineFor('a.x', rowsForBeat(s, cues, 'a.x'), cues);
    expect(timeline.bars.map((b) => [b.start, b.locked, b.lock])).toStrictEqual([[0, true, 'helper'], [1, true, null]]);
    expect(timeline.end).toBe(3);
  });
});

describe('copyAnimations', () => {
  const deepFreeze = <T>(v: T): T => {
    if (v && typeof v === 'object') Object.values(v).forEach(deepFreeze);
    return Object.freeze(v);
  };
  const talk = () => spine({}, deepFreeze({
    x: [
      { sel: '#p', effect: 'in', t: 0.5, dur: 2 }, { sel: '#q', effect: 'show', start: 'after', t: 0 },
      { sel: '#p', preset: 'pulse', start: 'with', t: 1, params: { n: 2 } }, { sel: '#r', effect: 'in', start: 'after', t: 0 },
    ],
    y: [{ sel: '#q', effect: 'out', t: 0 }],
  }));
  const noCues: CuesResult = { cues: [], digests: {} };

  it('copies the source steps to one target in every beat where the source has steps', () => {
    const { edits, jsRows, skipped } = copyAnimations(talk(), noCues, 'p', ['r']);
    expect(edits).toStrictEqual([{ beat: 'a.x', builds: [
      { sel: '#p', effect: 'in', t: 0.5, dur: 2 }, { sel: '#r', effect: 'in', t: 0.5, dur: 2 },
      { sel: '#q', effect: 'show', start: 'after', t: 0 },
      { sel: '#p', preset: 'pulse', start: 'with', t: 1, params: { n: 2 } }, { sel: '#r', preset: 'pulse', start: 'with', t: 0, params: { n: 2 } },
    ] }]);
    expect([jsRows, skipped]).toStrictEqual([[], 0]);
  });

  it('copies to two targets, replacing their existing steps, and ignores the source as a target', () => {
    const { edits } = copyAnimations(talk(), noCues, 'p', ['q', 'p', 's']);
    expect(edits.map((e) => e.beat)).toStrictEqual(['a.x']);
    expect(edits[0]!.builds.map((b) => [asSel(b), (b as { start?: string }).start])).toStrictEqual([
      ['#p', undefined], ['#q', undefined], ['#s', undefined], ['#p', 'with'], ['#q', 'with'], ['#s', 'with'], ['#r', 'after'],
    ]);
  });

  it('returns and counts the source JS rows without copying them', () => {
    const cues = cuesOf(jsCue({ beat: 'a.x', sel: '#p' }), jsCue({ beat: 'a.y', sel: '#p', lock: 'helper' }), jsCue({ sel: '#q', targets: ['#q'] }));
    const { edits, jsRows, skipped } = copyAnimations(talk(), cues, 'p', ['q']);
    expect(jsRows.map((r) => [r.beat, r.editable, r.lock])).toStrictEqual([['a.x', true, null], ['a.y', false, 'helper']]);
    expect(skipped).toBe(2);
    expect(edits.map((e) => [e.beat, e.builds.filter((b) => asSel(b) === '#q').length])).toStrictEqual([['a.x', 2]]);
  });

  it('returns no edits for the source alone and mutates no input', () => {
    const s = talk();
    const before = structuredClone(s.chapters);
    const toIds = Object.freeze(['p', 'q']);
    const { edits } = copyAnimations(s, noCues, 'p', toIds);
    expect(copyAnimations(s, noCues, 'p', ['p']).edits).toStrictEqual([]);
    expect(s.chapters).toStrictEqual(before);
    expect(JSON.parse(JSON.stringify(edits))).toStrictEqual(edits);
  });

  it('leaves out beats that a repeat paint would not change', () => {
    const s = talk();
    const once = copyAnimations(s, noCues, 'p', ['r']).edits[0]!;
    const painted = spine({}, { x: once.builds, y: [{ sel: '#q', effect: 'out', t: 0 }] });
    expect(copyAnimations(painted, noCues, 'p', ['r']).edits).toStrictEqual([]);
  });

  it('rejects ids that are not element ids', () => {
    for (const bad of ['r, #q', 'a.b', '']) {
      expect(() => copyAnimations(talk(), noCues, 'p', [bad])).toThrow(RangeError);
      expect(() => copyAnimations(talk(), noCues, bad, ['q'])).toThrow(RangeError);
    }
  });

  it('accepts only ids that make a valid CSS id selector', () => {
    for (const id of ['r', 'a-b_9', 'Z', '_x', '-x', '--x', 'é']) expect(() => copyAnimations(talk(), noCues, 'p', [id])).not.toThrow();
    for (const id of ['1a', '2col', '-1', '-', 'a.b', 'a b', '#r', '']) expect(() => copyAnimations(talk(), noCues, 'p', [id])).toThrow(RangeError);
  });

  // Beat-relative starts through core's resolveAnchors, as [sel, start] pairs.
  const starts = (steps: readonly unknown[]) => {
    const lowered = steps.map((s) => lowerStep(s as Record<string, unknown>, new Map())!);
    const at = resolveAnchors(lowered, 0, () => 1);
    return lowered.map((l, i) => [l.sel, at[i]]);
  };

  it('starts every copy with its source step and keeps the other steps timing', () => {
    const builds = [
      { sel: '#q', effect: 'in', t: 0, dur: 2 }, { sel: '#p', effect: 'in', start: 'after', t: 0, dur: 1 },
      { sel: '#z', effect: 'in', start: 'after', t: 0, dur: 3 }, { sel: '#p', effect: 'out', start: 'with', t: 0.5 },
      { sel: '#y', effect: 'in', start: 'after', t: 0 },
    ];
    const [edit] = copyAnimations(spine({}, { x: builds }), noCues, 'p', ['r', 's']).edits;
    const painted = starts(edit!.builds);
    const of = (sel: string) => painted.filter(([s]) => s === sel).map(([, t]) => t);
    expect([of('#p'), of('#r'), of('#s')]).toStrictEqual([[2, 3.5], [2, 3.5], [2, 3.5]]);
    expect(painted.filter(([s]) => ['#q', '#z', '#p', '#y'].includes(s as string))).toStrictEqual(starts(builds));
  });

  it('keeps the start field of a step that was anchored to a removed target step', () => {
    const builds = [{ sel: '#p', effect: 'in', t: 0 }, { sel: '#r', effect: 'in', t: 1 }, { sel: '#q', effect: 'show', start: 'with', t: 0 }];
    const [edit] = copyAnimations(spine({}, { x: builds }), noCues, 'p', ['r']).edits;
    expect(edit!.builds).toStrictEqual([{ sel: '#p', effect: 'in', t: 0 }, { sel: '#r', effect: 'in', t: 0 }, builds[2]]);
  });
});

const asSel = (b: unknown): unknown => (b as { sel?: unknown }).sel;
