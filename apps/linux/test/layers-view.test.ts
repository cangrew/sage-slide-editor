import { describe, expect, it } from 'vitest';
import { SpineSnapshot } from '@sage/app-core/inspector';
import type { Hold } from '../src/shared/state.ts';
import { currentLayerHold } from '../src/shared/state/layers.ts';
import { animationCounts, isDimmed } from '../src/renderer/src/layout/layers-view.ts';

const { chapters } = SpineSnapshot.parse(JSON.stringify({
  chapters: [
    { id: 'dfb', label: 'DFB', beats: [
      { id: 'a', label: 'A', builds: [{ sel: '#src1', effect: 'in', t: 0 }, { sel: '#src1', effect: 'out', t: 1 }, { sel: '.x', effect: 'in', t: 0 }, 7] },
      { id: 'b', label: 'B', builds: [{ sel: '#stn5', effect: 'in', t: 0 }] },
    ] },
    { id: 'end', label: 'End', beats: [{ id: 'c', label: 'C', builds: [{ sel: '#src1', effect: 'in', t: 0 }] }] },
  ],
}));

const hold = (index: number, at: number, chapter: string): Hold => ({ index, at, label: `${index}`, backup: false, chapter });
const holds = [hold(1, 0, 'intro'), hold(2, 2, 'dfb'), hold(3, 4, 'dfb'), hold(4, 6, 'dfb')];

describe('layers view', () => {
  it('counts the build steps naming each element across the talk, as Element mode lists them', () => {
    const counts = animationCounts(chapters);
    expect(counts.get('src1')).toBe(3);
    expect(counts.get('stn5')).toBe(1);
    expect(counts.has('x')).toBe(false);
    expect(animationCounts(null).size).toBe(0);
  });

  it('finds the chapter hold the canvas shows: the selected one, else the last one reached', () => {
    expect(currentLayerHold(holds, 'dfb', 3, 0)).toBe(1);
    expect(currentLayerHold(holds, 'dfb', null, 5)).toBe(1);
    expect(currentLayerHold(holds, 'dfb', null, 9)).toBe(2);
    expect(currentLayerHold(holds, 'dfb', 1, 0)).toBe(-1);
    expect(currentLayerHold(holds, null, 2, 2)).toBe(-1);
  });

  it('takes the hold ahead before the chapter starts, as the controller picks the chapter', () => {
    expect(currentLayerHold(holds, 'dfb', null, 1)).toBe(0);
    expect(currentLayerHold(holds, 'end', null, 1)).toBe(-1);
  });

  it('dims a row hidden at the current hold, and none when the hold is past the probed ones', () => {
    expect(isDimmed([true, false], 1)).toBe(true);
    expect(isDimmed([true, false], 0)).toBe(false);
    expect(isDimmed([true, false], -1)).toBe(false);
    expect(isDimmed([true, false], 2)).toBe(false);
  });
});
