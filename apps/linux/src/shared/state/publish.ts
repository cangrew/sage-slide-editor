// Publish, export, site staging, settings and onboarding (Phase 7).
// This feature's slice of AppState (AppState['publish']). Plain data only.

export interface PublishState {
  /** Placeholder until the feature lands. */
  ready: boolean;
}

export const initialPublish: PublishState = { ready: false };
