// The app state the main process owns and pushes to every window (the Swift TalkWindowModel's
// observable properties). Plain data only: it crosses IPC by structured clone. Each feature owns
// one slice; slices are replaced, never mutated.
import type { Diagnostic } from '@sage/app-core/sidecar-protocol';
import type { Hold } from '@sage/app-core/talk-folder';
import type { CanvasNodes, CanvasObject, CanvasTextState, CanvasToolKind } from '@sage/app-core/inspector-canvas';
import type { ElementResult } from '@sage/app-core/build-protocol';

export type { CanvasObject, CanvasTextState, CanvasToolKind, Diagnostic, Hold };
import { initialThumbs, type ThumbsState } from './state/thumbs.ts';
import { initialClaude, type ClaudeState } from './state/claude.ts';
import { initialThemes, type ThemesState } from './state/themes.ts';
import { initialPublish, type PublishState } from './state/publish.ts';
import { initialPresent, type PresentState } from './state/present.ts';
import { initialLayers, type LayersState } from './state/layers.ts';
import type { AskAbout } from './commands/claude.ts';
import { initialAnimations, type AnimationsState } from './state/animations.ts';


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

/** One member of a multi-selection: its box in stage px and details, as the canvas's info(id) reports them. */
export type SelectionItem = CanvasObject;

export interface EditingState {
  /** The talk can be edited at all (beat-format, film loaded). */
  canEdit: boolean;
  /** The object selected on the canvas (rect: where the format bar floats, in canvas px); with a set, its primary. */
  selection: CanvasObject | null;
  /** talk.element for the selection (its source, scene and build steps); null while fetching or when unknown. */
  element: ElementResult | null;
  /** Every member when two or more objects are selected, else empty. */
  multi: readonly SelectionItem[];
  /** The entered drawing's key (the canvas's drawing scope), null outside any drawing. */
  scope: string | null;
  /** Node mode (Edit Points) on a path, polyline or polygon, else null. */
  nodes: CanvasNodes | null;
  /** The id whose text has the caret. */
  textEditing: string | null;
  /** The formatting at the text selection while editing. */
  textState: CanvasTextState | null;
  /** The armed draw-to-place tool, else null. */
  tool: CanvasToolKind | null;
  canUndo: boolean;
  canRedo: boolean;
  undoTitle: string;
  redoTitle: string;
  busy: boolean;
  /** Beats changed by Claude or outside the app since they were last looked at. */
  changedBeats: readonly string[];
}

export interface SidecarState {
  mode: 'development' | 'bundled' | 'custom' | null;
  running: boolean;
}

/** A status line's Ask Claude action: claude.askAbout's parameters, for the line `status`. */
export interface StatusAsk {
  status: string;
  ask: AskAbout;
}

export interface AppState {
  document: DocumentState;
  playback: PlaybackState;
  editing: EditingState;
  sidecar: SidecarState;
  thumbs: ThumbsState;
  claude: ClaudeState;
  themes: ThemesState;
  publish: PublishState;
  present: PresentState;
  animations: AnimationsState;
  layers: LayersState;
  /** One line under the canvas ("Claude changed: scenes/line.html"). */
  status: string | null;
  /** An Ask Claude action for the status line, shown only while `status` is still its line. */
  statusAsk: StatusAsk | null;
  /** The banner over the canvas (the last good film stays visible under it). */
  error: string | null;
}

export const emptyDocument: DocumentState = {
  talk: null, filmURL: null, holds: [], chapters: [], duration: 0, diagnostics: [], generation: 0, offerPackage: false,
};

export const emptyEditing: EditingState = {
  canEdit: false, selection: null, element: null, multi: [], scope: null, nodes: null, textEditing: null, textState: null, tool: null,
  canUndo: false, canRedo: false, undoTitle: 'Undo', redoTitle: 'Redo', busy: false, changedBeats: [],
};

/** The ids an action on the selection acts on: the set's members, else the one selected object. */
export function selectedIds(e: EditingState): string[] {
  if (e.multi.length) return e.multi.map((i) => i.id);
  return e.selection ? [e.selection.id] : [];
}

export const initialState: AppState = {
  document: emptyDocument,
  playback: { t: 0, playing: false, selectedHold: null },
  editing: emptyEditing,
  sidecar: { mode: null, running: false },
  thumbs: initialThumbs,
  claude: initialClaude,
  themes: initialThemes,
  publish: initialPublish,
  present: initialPresent,
  animations: initialAnimations,
  layers: initialLayers,
  status: null,
  statusAsk: null,
  error: null,
};

/** Direct building may run now: an editable talk, paused, and not presenting (which suspends the canvas). */
export function canBuild(s: Pick<AppState, 'editing' | 'playback' | 'present'>): boolean {
  return s.editing.canEdit && !s.playback.playing && !s.present.running;
}

/** The beat of the selected hold, where an insert goes. */
export function selectedBeat(s: Pick<AppState, 'document' | 'playback'>): string | undefined {
  return s.document.holds.find((h) => h.index === s.playback.selectedHold)?.beat;
}

/** An insert can run now: direct building may run and the selected hold has a beat. The menu and the toolbar share it. */
export function canInsert(s: Pick<AppState, 'editing' | 'playback' | 'present' | 'document'>): boolean {
  return canBuild(s) && !!selectedBeat(s);
}
