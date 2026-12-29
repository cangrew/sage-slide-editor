// Presenting: audience and presenter windows, displays (Phase 8).
// This feature's slice of AppState (AppState['present']). Plain data only.

export interface PresentState {
  /** Placeholder until the feature lands. */
  ready: boolean;
}

export const initialPresent: PresentState = { ready: false };
