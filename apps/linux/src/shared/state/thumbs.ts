// Navigator thumbnails, the inspector's spine view and the transport (Phase 5).
// This feature's slice of AppState (AppState['thumbs']). Plain data only.

export interface ThumbsState {
  /** Placeholder until the feature lands. */
  ready: boolean;
}

export const initialThumbs: ThumbsState = { ready: false };
