// The app state the main process owns and pushes to every window (the Swift TalkWindowModel's
// observable properties). Plain data only: it crosses IPC by structured clone. Each feature owns
// one slice; slices are replaced, never mutated.
import type { Diagnostic } from '@sage/app-core/sidecar-protocol';
import type { Hold } from '@sage/app-core/talk-folder';

export type { Diagnostic, Hold };

export interface ChapterView {
  id: string;
  label: string;
  at: number;
  dark: boolean;
}

export interface TalkView {
  root: string;
  /** Folder name without `.talk`. */
  name: string;
  /** "parent/name", for the window title. */
  displayName: string;
  kind: 'beatFormat' | 'legacy';
  isPackage: boolean;
}

export interface DocumentState {
  talk: TalkView | null;
  /** The film URL the canvas loads (sage-film://...), null until a film exists. */
  filmURL: string | null;
  holds: readonly Hold[];
  chapters: readonly ChapterView[];
  duration: number;
  diagnostics: readonly Diagnostic[];
  /** Bumped by every open; views use it to drop stale work. */
  generation: number;
  /** A plain beat-format folder that could become a `.talk` package (and the offer was not dismissed). */
  offerPackage: boolean;
}

export interface PlaybackState {
  t: number;
  playing: boolean;
  selectedHold: number | null;
}

export interface SidecarState {
  mode: 'development' | 'bundled' | 'custom' | null;
  running: boolean;
}

export interface AppState {
  document: DocumentState;
  playback: PlaybackState;
  sidecar: SidecarState;
  /** One line under the canvas ("Claude changed: scenes/line.html"). */
  status: string | null;
  /** The banner over the canvas (the last good film stays visible under it). */
  error: string | null;
}

export const emptyDocument: DocumentState = {
  talk: null, filmURL: null, holds: [], chapters: [], duration: 0, diagnostics: [], generation: 0, offerPackage: false,
};

export const initialState: AppState = {
  document: emptyDocument,
  playback: { t: 0, playing: false, selectedHold: null },
  sidecar: { mode: null, running: false },
  status: null,
  error: null,
};
