import { describe, expect, it } from 'vitest';
import { HoldTimeline, TransportModel, formatClock } from '../src/transport.ts';
import type { ChapterInfo } from '../src/navigator.ts';
import type { Hold } from '../src/talk-folder.ts';

const holds: Hold[] = [
  { index: 1, at: 5, label: 'Title', backup: false },
  { index: 2, at: 13.5, label: 'Fifteen', backup: false },
  { index: 3, at: 36, label: 'Exploded', backup: false },
  { index: 4, at: 90, label: 'Backup', backup: true },
];
const chapters: ChapterInfo[] = [
  { id: 'line', label: 'The line', at: 0, dark: false },
  { id: 'phone', label: 'Inside the phone', at: 13.6, dark: true },
];

describe('transport', () => {
  it('timeline matches the engine', () => {
    const tl = new HoldTimeline(holds, 100);
    expect(tl.position(0)).toBeUndefined();
    expect(tl.position(4.99)).toBe(0); // within the 20 ms tolerance
    expect(tl.position(13.5)).toBe(1);
    expect(tl.current(13.5)?.index).toBe(2);
    expect(tl.current(0)).toBeUndefined();
    expect(tl.next(13.5)?.index).toBe(3);
    expect(tl.next(13.49)?.index).toBe(3); // 13.5 already counts as reached
    expect(tl.next(90)).toBeUndefined();
    expect(tl.previousTarget(13.5)).toBe(5); // left from a hold goes to the one before
    expect(tl.previousTarget(20)).toBe(13.5); // left mid-beat goes back to its start hold
    expect(tl.previousTarget(3)).toBe(0);
  });

  it('formats like the engine clock', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(65.9)).toBe('1:05');
    expect(formatClock(343)).toBe('5:43');
    expect(formatClock(-3)).toBe('0:00');
    expect(formatClock(Number.NaN)).toBe('0:00');
  });

  it('segments cover the film', () => {
    const m = new TransportModel(holds, chapters, 100);
    expect(m.segments.map((s) => s.id)).toStrictEqual(['line', 'phone']);
    expect(m.segments[0]!.x).toBe(0);
    expect(Math.abs(m.segments[0]!.width - 0.136)).toBeLessThan(1e-9);
    expect(Math.abs(m.segments[1]!.x + m.segments[1]!.width - 1)).toBeLessThan(1e-9);
    expect(m.segments[1]!.dark).toBe(true);
    expect(m.ticks.map((t) => t.x)).toStrictEqual([0.05, 0.135, 0.36, 0.9]);
    expect(m.ticks.at(-1)?.backup).toBe(true);
  });

  it('no chapters is one segment', () => {
    const m = new TransportModel([], [], 10);
    expect(m.segments.length).toBe(1);
    expect(m.segments[0]!.width).toBe(1);
  });

  it('scrubber maps both ways and clamps', () => {
    const m = new TransportModel(holds, chapters, 100);
    expect(m.time(0.25)).toBe(25);
    expect(m.time(1.5)).toBe(100);
    expect(m.fraction(-1)).toBe(0);
    expect(new TransportModel([], [], 0).fraction(3)).toBe(0);
    expect(m.fill(m.segments[0]!, 6.8)).toBe(0.5);
    expect(m.fill(m.segments[1]!, 6.8)).toBe(0);
    expect(m.fill({ ...m.segments[0]!, start: 4, end: 4 }, 5)).toBe(1);
    expect(m.fill({ ...m.segments[0]!, start: 4, end: 4 }, 3)).toBe(0);
  });

  it('labels', () => {
    const m = new TransportModel(holds, chapters, 343);
    expect(m.timeLabel(65)).toBe('1:05 / 5:43');
    expect(m.holdLabel(0)).toBe('0 / 4');
    expect(m.holdLabel(36)).toBe('3 / 4');
  });
});
