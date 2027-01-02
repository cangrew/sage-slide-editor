// The open talk's motion rows (talk.cues): the JS and build cues that feed the Animation pane,
// Timing locks and Claude. This feature's slice of AppState (AppState['motion']). Plain data only.
import type { Cue } from '@sage/app-core/cues-protocol';

export type { Cue };

export interface MotionState {
  /** The rows of the whole talk, empty while nothing editable is open or the last fetch failed. */
  cues: readonly Cue[];
  /** sha256 of every file a row points into, by talk-relative path (tells a later edit the rows are stale). */
  files: Readonly<Record<string, string>>;
  /** The rows are those of a fetch that succeeded (false before the first reply and after a close or failure). */
  loaded: boolean;
  /** Bumped by every fetch and close; a reply for an older generation is dropped. */
  generation: number;
  /** Why the last fetch failed (its rows are not kept, so no stale row locks a control). */
  error: string | null;
}

export const initialMotion: MotionState = { cues: [], files: {}, loaded: false, generation: 0, error: null };
