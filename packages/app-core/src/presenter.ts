// The state behind Present and Rehearse (port of Presenter.swift). The app relays the audience
// film's `{t, playing}` here; this decides what the presenter window shows and what each key
// does. No windows or web views, so it is testable on its own.
//
// Film times (`t`, hold times, durations, `elapsed`, `remaining`) are seconds; the injected
// `now` is a millisecond timestamp (Date.now()).

import { HoldTimeline, formatClock } from './transport.ts';
import type { Hold } from './talk-folder.ts';

export type PresenterMode = 'present' | 'rehearse';
export type PresenterPhase = { readonly kind: 'idle' } | { readonly kind: 'running'; readonly mode: PresenterMode } | { readonly kind: 'ended' };

/** Keys that mean something while presenting, in both windows. */
export type PresenterKey = 'space' | 'right' | 'left' | 'enter' | 'escape';

/** What the app must do to the film (and windows) in response. */
export type PresenterEffect =
  | { readonly kind: 'seek'; readonly at: number }
  | { readonly kind: 'next' }
  | { readonly kind: 'previous' }
  | { readonly kind: 'playThrough' }
  | { readonly kind: 'close' };

export interface PresenterSnapshot {
  readonly phase: PresenterPhase;
  readonly timeline: HoldTimeline;
  /** The talk length the clock counts down from (the film's duration unless set). */
  readonly target: number;
  readonly t: number;
  readonly playing: boolean;
  /** When the talk clock started; absent until the first advance in Present mode. */
  readonly clockStart?: number;
  readonly endedAt?: number;
}

const MS_PER_SECOND = 1000;
/** Rounds a negative remaining time up, so -0.5 s reads "-0:01" like the engine. */
const OVERTIME_ROUNDING = 0.999;

/** Maps the engine's key names (`KeyboardEvent.key`) to presenter keys. */
export function presenterKeyForDOMKey(k: string): PresenterKey | undefined {
  switch (k) {
    case ' ': return 'space';
    case 'ArrowRight': case 'PageDown': return 'right';
    case 'ArrowLeft': case 'PageUp': return 'left';
    case 'Enter': return 'enter';
    case 'Escape': return 'escape';
    default: return undefined;
  }
}

export class PresenterState {
  private snapshot: PresenterSnapshot;
  private readonly listeners = new Set<(s: PresenterSnapshot) => void>();

  constructor(holds: readonly Hold[], duration: number, target?: number) {
    this.snapshot = { phase: { kind: 'idle' }, timeline: new HoldTimeline(holds, duration), target: target ?? duration, t: 0, playing: false };
  }

  get state(): PresenterSnapshot { return this.snapshot; }

  subscribe(listener: (s: PresenterSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private set(next: PresenterSnapshot): void {
    this.snapshot = next;
    for (const l of [...this.listeners]) l(next);
  }

  get isRunning(): boolean { return this.snapshot.phase.kind === 'running'; }

  get mode(): PresenterMode | undefined {
    const p = this.snapshot.phase;
    return p.kind === 'running' ? p.mode : undefined;
  }

  // Inputs

  /** Starts presenting at film time `at`. Rehearse starts the clock at once and plays through. */
  start(mode: PresenterMode, at: number, now: number): PresenterEffect[] {
    const { clockStart: _c, endedAt: _e, ...rest } = this.snapshot;
    const rehearse = mode === 'rehearse';
    this.set({ ...rest, phase: { kind: 'running', mode }, t: at, playing: false, ...(rehearse ? { clockStart: now } : {}) });
    return rehearse ? [{ kind: 'seek', at }, { kind: 'playThrough' }] : [{ kind: 'seek', at }];
  }

  /** A key pressed in either window. Undefined when the key is not ours (let it through). */
  press(key: PresenterKey, now: number): PresenterEffect[] | undefined {
    if (!this.isRunning) return undefined;
    switch (key) {
      case 'space': case 'right': this.startClock(now); return [{ kind: 'next' }];
      case 'left': return [{ kind: 'previous' }];
      case 'enter': this.startClock(now); return [{ kind: 'playThrough' }];
      case 'escape': return this.end(now);
    }
  }

  /** Ends presenting (Esc, the menu item, or a closed window). */
  end(now: number): PresenterEffect[] {
    if (!this.isRunning) return [];
    this.set({ ...this.snapshot, phase: { kind: 'ended' }, endedAt: now, playing: false });
    return [{ kind: 'close' }];
  }

  /** The audience film's state, relayed by the app after every render. */
  update(t: number, playing: boolean): void {
    this.set({ ...this.snapshot, t, playing });
  }

  /** A rebuilt film while presenting keeps the clock and position. */
  replaceHolds(holds: readonly Hold[], duration: number): void {
    const keepTarget = this.snapshot.target === this.snapshot.timeline.duration;
    this.set({ ...this.snapshot, timeline: new HoldTimeline(holds, duration), target: keepTarget ? duration : this.snapshot.target });
  }

  setTarget(target: number): void {
    this.set({ ...this.snapshot, target });
  }

  private startClock(now: number): void {
    if (this.snapshot.clockStart === undefined) this.set({ ...this.snapshot, clockStart: now });
  }

  // What the presenter window shows

  /** The hold the speaker is talking to: while playing, the hold being played toward; while holding, the hold reached. */
  get currentHold(): Hold | undefined {
    const { timeline, t, playing } = this.snapshot;
    return playing ? timeline.next(t) : timeline.current(t);
  }

  get notes(): string { return this.currentHold?.notes ?? ''; }

  /** The hold after the current one (undefined means "End"). */
  get nextHold(): Hold | undefined {
    const { timeline, t } = this.snapshot;
    const cur = this.currentHold;
    const i = cur ? timeline.holds.indexOf(cur) : -1;
    if (i === -1) return timeline.next(t);
    return timeline.holds[i + 1];
  }

  get nextLabel(): string {
    const n = this.nextHold;
    if (!n) return 'End';
    return n.label === '' ? `Hold ${n.index}` : n.label;
  }

  get positionLabel(): string {
    const { timeline, t } = this.snapshot;
    return `hold ${(timeline.position(t) ?? -1) + 1} / ${timeline.holds.length} · ${formatClock(t)}`;
  }

  /** Seconds the talk clock has run (stops at the end). */
  elapsed(now: number): number {
    const { clockStart, endedAt } = this.snapshot;
    if (clockStart === undefined) return 0;
    return Math.max(0, ((endedAt ?? now) - clockStart) / MS_PER_SECOND);
  }

  /** Seconds left; negative once the talk runs over. */
  remaining(now: number): number { return this.snapshot.target - this.elapsed(now); }

  /** "-0:12" when over time. */
  static formatSigned(seconds: number): string {
    return seconds < 0 ? `-${formatClock(-seconds + OVERTIME_ROUNDING)}` : formatClock(seconds);
  }
}
