// The transport bar under the canvas (PLAN 5.1). Port of Transport.swift: hold arithmetic that
// matches talk.js exactly (`cpIndex`, `nextCp`, `fmt`), so the transport and presenter agree
// with the engine about which hold the film is on.

import type { ChapterInfo } from './navigator.ts';
import type { Hold } from './talk-folder.ts';

/** The engine's tolerance: a hold counts as reached 20 ms early. */
export const HOLD_EPSILON = 0.02;

/** "m:ss", floored, like the engine's clock. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Number.isFinite(seconds) ? Math.floor(seconds) : 0);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class HoldTimeline {
  readonly holds: readonly Hold[];
  readonly duration: number;

  constructor(holds: readonly Hold[], duration: number) {
    this.holds = [...holds].sort((a, b) => a.at - b.at);
    this.duration = duration;
  }

  /** Position (0-based) of the hold at or before `t`; undefined before the first hold. */
  position(t: number): number | undefined {
    const i = this.holds.findLastIndex((h) => h.at <= t + HOLD_EPSILON);
    return i === -1 ? undefined : i;
  }

  current(t: number): Hold | undefined {
    const p = this.position(t);
    return p === undefined ? undefined : this.holds[p];
  }

  /** The first hold strictly after `t`. */
  next(t: number): Hold | undefined {
    return this.holds.find((h) => h.at > t + HOLD_EPSILON);
  }

  /** Where the left arrow goes: the hold before the one just passed (talk.js `prev`), or 0. */
  previousTarget(t: number): number {
    const p = this.position(t - 0.05);
    return p === undefined ? 0 : this.holds[p]!.at;
  }
}

export interface Segment {
  id: string;
  label: string;
  start: number;
  end: number;
  dark: boolean;
  /** Left edge and width as fractions of the duration. */
  x: number;
  width: number;
}

export interface Tick {
  hold: number;
  x: number;
  backup: boolean;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** What the transport bar draws: chapter segments and hold ticks on a scrubber, and labels. */
export class TransportModel {
  readonly timeline: HoldTimeline;
  readonly segments: readonly Segment[];
  readonly ticks: readonly Tick[];

  constructor(holds: readonly Hold[], chapters: readonly ChapterInfo[], duration: number) {
    const d = Math.max(duration, 0.001);
    this.timeline = new HoldTimeline(holds, duration);
    const chs = [...chapters].sort((a, b) => a.at - b.at);
    const marks = chs.length === 0 ? [{ id: 'all', label: '', at: 0, dark: false }] : chs;
    this.segments = marks.map((c, i) => {
      const start = clamp(c.at, 0, d);
      const following = marks[i + 1];
      const end = following ? Math.min(Math.max(following.at, start), d) : d;
      return { id: c.id, label: c.label, start, end, dark: c.dark, x: start / d, width: (end - start) / d };
    });
    this.ticks = this.timeline.holds.map((h) => ({ hold: h.index, x: clamp(h.at / d, 0, 1), backup: h.backup }));
  }

  get duration(): number { return this.timeline.duration; }

  /** Scrubber fraction for a time, clamped to 0...1. */
  fraction(t: number): number { return this.duration > 0 ? clamp(t / this.duration, 0, 1) : 0; }

  /** Time for a scrubber fraction, clamped to the film. */
  time(f: number): number { return clamp(f, 0, 1) * this.duration; }

  /** Fill of a segment (0...1) at time t, as the engine's own chapter bar draws it. */
  fill(segment: Segment, t: number): number {
    const len = segment.end - segment.start;
    return len > 0 ? clamp((t - segment.start) / len, 0, 1) : t >= segment.start ? 1 : 0;
  }

  /** "1:05 / 5:43" */
  timeLabel(t: number): string { return `${formatClock(t)} / ${formatClock(this.duration)}`; }

  /** "12 / 61" (0 before the first hold), like the engine's hold counter. */
  holdLabel(t: number): string { return `${(this.timeline.position(t) ?? -1) + 1} / ${this.timeline.holds.length}`; }
}
