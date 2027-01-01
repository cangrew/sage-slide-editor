import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { copyStepsOps, findSteps, insertLifetimeOps, nextChapterStart, removeStepsOps } from '../src/compose.ts';
import { ISSTA, spineOf } from './helpers.ts';

const issta = JSON.parse(readFileSync(path.join(ISSTA, 'talk.json'), 'utf8'));

const cuts = spineOf([
  { id: 'a', beats: [{ id: 'a1', hold: 0.25 }, { id: 'a2' }] },
  { id: 'b', backup: true, beats: [{ id: 'b1' }] },
  { id: 'empty', beats: [] },
  { id: 'c', beats: [{ id: 'c1', hold: 0 }] },
  { id: 'd', backup: true, beats: [{ id: 'd1' }] },
]);

function withBuilds(builds: Record<string, unknown[]>) {
  const beats = Object.entries(builds).map(([id, steps]) => ({ id, hold: 5, builds: steps }));
  return spineOf([{ id: 'ch', beats }]);
}

describe('nextChapterStart', () => {
  it('finds the first beat of the next chapter in the same cut', () => {
    expect(nextChapterStart(issta, 'tools')).toBe('results.rq1');
    expect(nextChapterStart(cuts, 'a')).toBe('c.c1');
    expect(nextChapterStart(cuts, 'b')).toBe('d.d1');
  });

  it('gives null for the last chapter of a cut and refuses an unknown chapter', () => {
    expect(nextChapterStart(issta, 'omt')).toBeNull();
    expect(nextChapterStart(cuts, 'd')).toBeNull();
    expect(() => nextChapterStart(cuts, 'zz')).toThrow(/no chapter "zz"/);
  });
});

describe('insertLifetimeOps', () => {
  it('issta26 tools.d4c fades in at d4c and out at the first beat of results', () => {
    expect(insertLifetimeOps(issta, 'tools.d4c', 'tools-x-box-1a2b')).toEqual([
      { op: 'setBuilds', args: { ref: 'tools.d4c', builds: [{ sel: '#tools-x-box-1a2b', t: 0, preset: 'fade', dur: 0.6 }] } },
      { op: 'setBuilds', args: { ref: 'results.rq1', builds: [{ sel: '#tools-x-box-1a2b', t: 0, preset: 'fade-out', dur: 0.6 }] } },
    ]);
  });

  it('clamps the entrance to an explicit hold', () => {
    const [entrance] = insertLifetimeOps(cuts, 'a.a1', 'x');
    expect(entrance!.args.builds).toEqual([{ sel: '#x', t: 0, preset: 'fade', dur: 0.25 }]);
  });

  it('gives the last chapter no exit', () => {
    expect(insertLifetimeOps(issta, 'omt.thanks', 'x').map((e) => e.args.ref)).toEqual(['omt.thanks']);
  });

  it('keeps a backup chapter inside the backup cut', () => {
    expect(insertLifetimeOps(cuts, 'b.b1', 'x').map((e) => e.args.ref)).toEqual(['b.b1', 'd.d1']);
    expect(insertLifetimeOps(issta, 'backup.agent', 'x').map((e) => e.args.ref)).toEqual(['backup.agent']);
  });

  it('never removes the entrance: a zero hold keeps it with dur 0, and existing steps stay', () => {
    const [entrance] = insertLifetimeOps(cuts, 'c.c1', 'x');
    expect(entrance!.args.builds).toEqual([{ sel: '#x', t: 0, preset: 'fade', dur: 0 }]);
    const spine = withBuilds({ one: [{ sel: '#old', t: 1, effect: 'show' }] });
    expect(insertLifetimeOps(spine, 'ch.one', 'x')[0]!.args.builds).toEqual([
      { sel: '#old', t: 1, effect: 'show' }, { sel: '#x', t: 0, preset: 'fade', dur: 0.6 },
    ]);
  });

  it('refuses an unknown beat and a bad id', () => {
    expect(() => insertLifetimeOps(cuts, 'a.zz', 'x')).toThrow(/no beat "a.zz"/);
    expect(() => insertLifetimeOps(cuts, 'a.a1', 'x y')).toThrow(/element id/);
  });
});

const steps = {
  one: [
    { sel: '#box', t: 0, preset: 'fade' },
    { sel: '#box .label', t: 1, effect: 'in' },
    { sel: '#box-label', t: 2, effect: 'in' },
    { sel: '#box + p', t: 3, effect: 'show' },
  ],
  two: [{ sel: '#other, #box>span', t: 0, effect: 'hide' }, 'junk'],
  three: [{ sel: '#other', t: 0, effect: 'in' }],
};

const tricky = {
  one: [
    { sel: '#box :is(.a, .b)', t: 0, effect: 'in' },
    { sel: '#box.on, #x:not(#box)', t: 1, effect: 'in' },
    { sel: '#box:hover', t: 2, effect: 'in' },
    { sel: '.stage #box[data-k="a,b"]', t: 3, effect: 'in' },
    { sel: '#box.on ~ p, #box-label', t: 4, effect: 'in' },
  ],
};

describe('findSteps', () => {
  it('finds the steps that target an element or its descendants', () => {
    expect(findSteps(withBuilds(steps), ['box']).map((s) => [s.ref, s.index])).toEqual([['ch.one', 0], ['ch.one', 1], ['ch.two', 0]]);
    expect(findSteps(withBuilds(tricky), ['box']).map((s) => s.index)).toEqual([0, 1, 2, 3]);
  });
});

describe('removeStepsOps', () => {
  it('removes the steps of an element and its descendants, keeping the rest', () => {
    expect(removeStepsOps(withBuilds(steps), ['box'])).toEqual([
      { op: 'setBuilds', args: { ref: 'ch.one', builds: [steps.one[2], steps.one[3]] } },
      { op: 'setBuilds', args: { ref: 'ch.two', builds: [{ sel: '#other', t: 0, effect: 'hide' }, 'junk'] } },
    ]);
  });

  it('removes the builds key when no step is left', () => {
    expect(removeStepsOps(withBuilds(steps), ['other'])).toEqual([
      { op: 'setBuilds', args: { ref: 'ch.two', builds: [{ sel: '#box>span', t: 0, effect: 'hide' }, 'junk'] } },
      { op: 'setBuilds', args: { ref: 'ch.three', builds: null } },
    ]);
  });

  it('splits only top-level commas and matches compounds on the element itself', () => {
    expect(removeStepsOps(withBuilds(tricky), ['box'])).toEqual([
      { op: 'setBuilds', args: { ref: 'ch.one', builds: [{ sel: '#x:not(#box)', t: 1, effect: 'in' }, tricky.one[4]] } },
    ]);
  });

  it('never removes the entrance of an ancestor when a descendant goes', () => {
    expect(removeStepsOps(withBuilds(steps), ['label'])).toEqual([]);
  });
});

describe('copyStepsOps', () => {
  it('copies each matching step after its original with the ids mapped', () => {
    expect(copyStepsOps(withBuilds(steps), { box: 'conn' })).toEqual([
      { op: 'setBuilds', args: { ref: 'ch.one', builds: [
        steps.one[0], { sel: '#conn', t: 0, preset: 'fade' },
        steps.one[1], { sel: '#conn .label', t: 1, effect: 'in' },
        steps.one[2], steps.one[3],
      ] } },
      { op: 'setBuilds', args: { ref: 'ch.two', builds: [steps.two[0], { sel: '#conn>span', t: 0, effect: 'hide' }, 'junk'] } },
    ]);
  });

  it('copies compound and nested selectors whole', () => {
    expect(copyStepsOps(withBuilds(tricky), { box: 'conn' })).toEqual([
      { op: 'setBuilds', args: { ref: 'ch.one', builds: [
        tricky.one[0], { sel: '#conn :is(.a, .b)', t: 0, effect: 'in' },
        tricky.one[1], { sel: '#conn.on', t: 1, effect: 'in' },
        tricky.one[2], { sel: '#conn:hover', t: 2, effect: 'in' },
        tricky.one[3], { sel: '.stage #conn[data-k="a,b"]', t: 3, effect: 'in' },
        tricky.one[4],
      ] } },
    ]);
  });

  it('leaves the spine untouched when nothing matches', () => {
    const spine = withBuilds(steps);
    const before = JSON.stringify(spine);
    expect(copyStepsOps(spine, { nope: 'x' })).toEqual([]);
    expect(() => copyStepsOps(spine, { box: 'a b' })).toThrow(/element id/);
    expect(JSON.stringify(spine)).toBe(before);
  });
});
