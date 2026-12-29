// Navigator thumbnails, the inspector's spine view and the transport (Phase 5).
// This feature's slice of AppState (AppState['thumbs']). Plain data only.
import type { SpineChapter } from '@sage/app-core/inspector';

export type { SpineChapter };

/** One hold's thumbnail as the navigator shows it. */
export interface ThumbImage {
  /** sage-film://<id>/<file>.png?v=<n>, served from the thumbnail cache folder. */
  url: string;
  /** Current for the film as built now (a stale one shows dimmed with a spinner). */
  fresh: boolean;
}

export interface ThumbsState {
  /** By hold time key (`thumbKey(at)`). */
  images: Readonly<Record<string, ThumbImage>>;
  /** Hold time keys that are current for the film. */
  fresh: readonly string[];
  /** Counters for the self-test and the status line. */
  rendered: number;
  adopted: number;
  loadedFromDisk: number;
  busy: boolean;
  /** Holds asked for that are not current yet. */
  pending: number;
  /** Navigator sections the user collapsed. */
  collapsed: readonly string[];
  /** talk.json's chapters and beats (beat-format talks), for the inspector. */
  spine: readonly SpineChapter[] | null;
  /** The last edit's error (EditSession.lastError), shown under the inspector. */
  editError: string | null;
}

export const initialThumbs: ThumbsState = {
  images: {}, fresh: [], rendered: 0, adopted: 0, loadedFromDisk: 0, busy: false, pending: 0, collapsed: [], spine: null, editError: null,
};

/** A hold time as thumbnails key it (ThumbnailCache.timeKey): millisecond precision. */
export const thumbKey = (at: number): string => at.toFixed(3);
