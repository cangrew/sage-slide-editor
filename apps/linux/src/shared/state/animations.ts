// The Animation pane and the preset catalog the Timing picker reads (Direct Building B6).
// This feature's slice of AppState (AppState['animations']). Plain data only: the main process
// fills the catalog from presets.list (animations/install.ts).
import type { Preset } from '@sage/app-core/preset-protocol';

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
  /** 'claude' when Claude wrote the preset (the gallery badges it). */
  made?: 'app' | 'claude';
}

/** The step the canvas is previewing now. */
export interface AnimationPreviewView {
  /** The element the preview plays on. */
  target: string;
  presetId: string;
}

/** The preset editor's draft (animations/editor-controller.ts). */
export interface PresetEditorView {
  /** Unique per draft, so the sheet can tell a reopened draft from the last one. */
  key: number;
  doc: Preset;
  /** What presets.expand reported for the draft at the last validation. */
  problems: readonly string[];
  /** Why the last open or save failed, or what it did. */
  status: string | null;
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
  editor: PresetEditorView | null;
  /** The last animations.show asked for the preset gallery (Format > Add Animation...). */
  gallery: boolean;
}

export const initialAnimations: AnimationsState = {
  catalog: [], selectedId: null, loading: false, status: null, previewing: null, shown: 0, editor: null, gallery: false,
};
