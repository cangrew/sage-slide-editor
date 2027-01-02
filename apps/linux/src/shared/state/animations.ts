// The Animation pane and the preset catalog the Timing picker reads (Direct Building B6).
// This feature's slice of AppState (AppState['animations']). Plain data only: the main process
// fills the catalog from presets.list (animations/install.ts).

/** Where a preset comes from; a talk preset shadows a library or built-in one with its id. */
export type PresetScope = 'builtin' | 'library' | 'talk';

/** One preset card in the gallery and the Timing picker. */
export interface PresetCardView {
  id: string;
  name: string;
  /** entrance, emphasis, exit or path, as the preset document declares it. */
  category: string;
  scope: PresetScope;
  description: string | null;
  /** Who wrote the preset document; 'claude' shows the persistent Claude badge. */
  made: 'app' | 'claude' | null;
}

/** The step the canvas is previewing now. */
export interface AnimationPreviewView {
  /** The element the preview plays on. */
  target: string;
  presetId: string;
}

export interface AnimationsState {
  catalog: readonly PresetCardView[];
  selectedId: string | null;
  /** presets.list is in flight. */
  loading: boolean;
  /** Why the last load or action failed, or what it did. */
  status: string | null;
  previewing: AnimationPreviewView | null;
  /** Bumped by animations.show; the talk window switches to the Animation tab when it changes. */
  shown: number;
  /** The last animations.show asked for the preset gallery (Format > Add Animation...). */
  gallery: boolean;
  /**
   * Talk-scope ids that first appeared after a talk.changed of author claude, flagged
   * New from Claude until the talk closes.
   */
  newFromClaude: readonly string[];
}

export const initialAnimations: AnimationsState = {
  catalog: [], selectedId: null, loading: false, status: null, previewing: null, shown: 0, gallery: false, newFromClaude: [],
};
