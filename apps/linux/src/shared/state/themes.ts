// The theme library, theme editor and font picker (Phase 7).
// This feature's slice of AppState (AppState['themes']). Plain data only.

export interface ThemesState {
  /** Placeholder until the feature lands. */
  ready: boolean;
}

export const initialThemes: ThemesState = { ready: false };
