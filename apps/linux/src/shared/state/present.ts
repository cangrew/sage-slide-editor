// Presenting: audience and presenter windows, displays (Phase 8).
// This feature's slice of AppState (AppState['present']). Plain data only: the main process
// builds it from app-core's PresenterState and DisplayAssignment (main/present/present-view.ts).

export interface PresentDisplay {
  id: number;
  name: string;
  /** The primary display. */
  isMain: boolean;
}

/** A remembered display choice; null in the state means Automatic. */
export interface PresentChoice {
  id: number;
  name: string;
}

export interface PresentHoldView {
  index: number;
  /** The hold's label, or "Hold n" when it has none. */
  title: string;
  /** The hold's thumbnail (sage-film://...), when the thumbnail store has one. */
  thumbnail: string | null;
}

export interface PresentState {
  running: boolean;
  mode: 'present' | 'rehearse' | null;
  /** The audience film's time and play state (relayed from its talk-sync). */
  t: number;
  playing: boolean;
  /** Millisecond timestamps (Date.now()); the clock waits for the first advance in Present mode. */
  clockStart: number | null;
  endedAt: number | null;
  /** Seconds the REMAINING clock counts down from. */
  target: number;
  /** The NOTES heading: the current hold's title, or "Press Space to begin". */
  currentTitle: string;
  notes: string;
  /** The hold after the current one; null at the end of the talk. */
  next: PresentHoldView | null;
  nextLabel: string;
  positionLabel: string;
  /** The film the presenter's NOW mirror shows (main loads it; this is for display only). */
  mirrorURL: string | null;
  displays: readonly PresentDisplay[];
  audienceChoice: PresentChoice | null;
  presenterChoice: PresentChoice | null;
  /** Where the windows go now (indices into displays). */
  placement: { audience: number; presenter: number } | null;
}

export const initialPresent: PresentState = {
  running: false, mode: null, t: 0, playing: false, clockStart: null, endedAt: null, target: 0,
  currentTitle: 'Press Space to begin', notes: '', next: null, nextLabel: 'End', positionLabel: '',
  mirrorURL: null, displays: [], audienceChoice: null, presenterChoice: null, placement: null,
};
