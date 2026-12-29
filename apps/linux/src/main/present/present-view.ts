// What the presenter window shows (PresenterView in Presentation.swift), as AppState['present'].
// Built from app-core's PresenterState and the displays; pure, so it is unit-tested.
import type { DisplayChoice, Placement } from '@sage/app-core/display-assignment';
import type { PresenterState } from '@sage/app-core/presenter';
import type { Hold } from '@sage/app-core/talk-folder';
import type { PresentDisplay, PresentState } from '../../shared/state/present.ts';

export interface PresentViewInput {
  presenter: PresenterState;
  mirrorURL: string | null;
  displays: readonly PresentDisplay[];
  audienceChoice: DisplayChoice | undefined;
  presenterChoice: DisplayChoice | undefined;
  placement: Placement | undefined;
  /** The thumbnail store's URL for a hold, if it has one. */
  thumbnail: (hold: Hold) => string | undefined;
}

export const holdTitle = (h: Hold): string => (h.label === '' ? `Hold ${h.index}` : h.label);

export function presentView(i: PresentViewInput): PresentState {
  const p = i.presenter, s = p.state, current = p.currentHold, next = p.nextHold;
  return {
    running: p.isRunning,
    mode: p.mode ?? null,
    t: s.t,
    playing: s.playing,
    clockStart: s.clockStart ?? null,
    endedAt: s.endedAt ?? null,
    target: s.target,
    currentTitle: current ? holdTitle(current) : 'Press Space to begin',
    notes: p.notes,
    next: next ? { index: next.index, title: holdTitle(next), thumbnail: i.thumbnail(next) ?? null } : null,
    nextLabel: p.nextLabel,
    positionLabel: p.positionLabel,
    mirrorURL: i.mirrorURL,
    displays: i.displays,
    audienceChoice: i.audienceChoice ? { ...i.audienceChoice } : null,
    presenterChoice: i.presenterChoice ? { ...i.presenterChoice } : null,
    placement: i.placement ? { ...i.placement } : null,
  };
}
