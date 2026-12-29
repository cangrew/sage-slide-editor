// The presenter header's clocks (PresenterView.header in Presentation.swift): elapsed since the
// first advance, remaining of the target (orange under a minute, red once over), and the wall
// clock. Pure, so it is unit-tested.
import { PresenterState } from '@sage/app-core/presenter';
import { formatClock } from '@sage/app-core/transport';
import type { PresentState } from '../../../shared/state/present.ts';

const MS_PER_SECOND = 1000;
/** Under this many seconds left the REMAINING clock turns orange. */
export const WARN_SECONDS = 60;

export type ClockTone = 'normal' | 'warn' | 'over';

export interface PresenterClocks {
  elapsed: string;
  remaining: string;
  tone: ClockTone;
}

export function presenterClocks(p: Pick<PresentState, 'clockStart' | 'endedAt' | 'target'>, now: number): PresenterClocks {
  const elapsed = p.clockStart === null ? 0 : Math.max(0, ((p.endedAt ?? now) - p.clockStart) / MS_PER_SECOND);
  const remaining = p.target - elapsed;
  return {
    elapsed: PresenterState.formatSigned(elapsed),
    remaining: `${PresenterState.formatSigned(remaining)} of ${formatClock(p.target)}`,
    tone: remaining < 0 ? 'over' : remaining < WARN_SECONDS ? 'warn' : 'normal',
  };
}

/** The wall clock, hours and minutes in the user's locale ("3:07 PM", "15:07"). */
export function wallClock(now: number, locale?: string): string {
  return new Date(now).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}
