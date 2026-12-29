// The Claude pane and the Materials tab (Phase 6).
// This feature's slice of AppState (AppState['claude']). Plain data only.

export interface ClaudeState {
  /** Placeholder until the feature lands. */
  ready: boolean;
}

export const initialClaude: ClaudeState = { ready: false };
