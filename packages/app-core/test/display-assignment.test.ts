import { describe, expect, it } from 'vitest';
import { choiceOf, findDisplay, placeWindows, placementShared, swapped, type Display } from '../src/display-assignment.ts';

const laptop: Display = { id: 1, name: 'Built-in Retina Display', isMain: true };
const projector: Display = { id: 7, name: 'EPSON PJ', isMain: false };
const monitor: Display = { id: 9, name: 'LG UltraFine', isMain: false };

describe('display assignment', () => {
  it('automatic puts the film on the external display', () => {
    expect(placeWindows([laptop], undefined, undefined)).toStrictEqual({ audience: 0, presenter: 0 });
    expect(placementShared(placeWindows([laptop], undefined, undefined)!)).toBe(true);
    expect(placeWindows([laptop, projector], undefined, undefined)).toStrictEqual({ audience: 1, presenter: 0 });
    expect(placeWindows([], undefined, undefined)).toBeUndefined();
  });

  it('explicit choices win', () => {
    const three = [laptop, projector, monitor];
    expect(placeWindows(three, choiceOf(monitor), choiceOf(projector))).toStrictEqual({ audience: 2, presenter: 1 });
    // Film on the laptop: the presenter moves to an external display.
    expect(placeWindows(three, choiceOf(laptop), undefined)).toStrictEqual({ audience: 0, presenter: 1 });
    // Presenter on the projector: the film takes a display that is neither it nor the main one.
    expect(placeWindows(three, undefined, choiceOf(projector))).toStrictEqual({ audience: 2, presenter: 1 });
    // Both on one display is allowed (the presenter waits behind the film).
    expect(placementShared(placeWindows(three, choiceOf(projector), choiceOf(projector))!)).toBe(true);
  });

  it('a missing display falls back to automatic', () => {
    expect(placeWindows([laptop], choiceOf(projector), undefined)).toStrictEqual({ audience: 0, presenter: 0 });
    // Reconnected under a new id: found by name.
    const back: Display = { id: 42, name: 'EPSON PJ', isMain: false };
    expect(placeWindows([laptop, monitor, back], choiceOf(projector), undefined)).toStrictEqual({ audience: 2, presenter: 0 });
    // Two displays with that name: ambiguous, so automatic.
    const twin: Display = { id: 43, name: 'EPSON PJ', isMain: false };
    expect(findDisplay(choiceOf(projector), [laptop, back, twin])).toBeUndefined();
    expect(findDisplay(undefined, [laptop])).toBeUndefined();
  });

  it('swap exchanges the displays', () => {
    const ds = [laptop, projector];
    const p = placeWindows(ds, undefined, undefined)!;
    const s = swapped(ds, p);
    expect(placeWindows(ds, s.audience, s.presenter)).toStrictEqual({ audience: 0, presenter: 1 });
  });

  it('without a display flagged main, the first is the main one', () => {
    const a: Display = { id: 1, name: 'A', isMain: false };
    const b: Display = { id: 2, name: 'B', isMain: false };
    expect(placeWindows([a, b], undefined, undefined)).toStrictEqual({ audience: 1, presenter: 0 });
    // Only the main display is chosen for the film, and it is the only one: the presenter shares it.
    expect(placeWindows([a], choiceOf(a), undefined)).toStrictEqual({ audience: 0, presenter: 0 });
  });
});
