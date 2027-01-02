// The Layers navigator tab (D6b).
// This feature's slice of AppState (AppState['layers']): the current chapter's objects as a
// stacking-order tree, flattened into rows, and the ids the user hid in the panel. Plain data
// only: the main process builds it from the canvas layers probe after validating it (D6.3b).
import type { Hold } from '@sage/app-core/talk-folder';

/** Who made an element (its data-made mark); null when it carries none. */
export type LayerMade = 'app' | 'claude';

export interface LayerRowView {
  readonly id: string;
  /** The nearest [id] ancestor inside the same root, null for a top-level row. */
  readonly parent: string | null;
  /** Nesting depth in the tree, 0 for a top-level row. */
  readonly depth: number;
  readonly tag: string;
  /** data-name, then the snippet, then the id. */
  readonly label: string;
  readonly made: LayerMade | null;
  /** data-locked: the canvas will not hit it, Layers still selects it. */
  readonly locked: boolean;
  /** The beat range it is visible over ("tools.d4c to end"). */
  readonly range: string;
  /** Per hold of the chapter: visible at that hold. */
  readonly visible: readonly boolean[];
}

export interface LayersState {
  /** The chapter id the rows belong to, null before the first refresh. */
  readonly chapter: string | null;
  /** Rows in stacking order, topmost first, children after their parent. */
  readonly rows: readonly LayerRowView[];
  /** Ids hidden on the canvas from the panel (view only, never written to the talk). */
  readonly hidden: readonly string[];
  /** The last Rename… from a row's menu: the pane opens #id's name field when n changes. */
  readonly renameRequest: { readonly id: string; readonly n: number } | null;
}

export const initialLayers: LayersState = { chapter: null, rows: [], hidden: [], renameRequest: null };

/**
 * The index among a chapter's holds (`own`, in order) of the one the canvas shows: the selected
 * hold, else the last one at or before t, else the hold ahead. -1 when another chapter's hold is
 * selected or there are none. The pane dims by it and LayersController.select seeks by it.
 */
export function chapterHoldIndex(own: readonly Hold[], selectedHold: number | null, t: number): number {
  if (selectedHold !== null) return own.findIndex((h) => h.index === selectedHold);
  if (own.length === 0) return -1;
  return own.reduce((last, h, i) => (h.at <= t ? i : last), 0);
}

/** chapterHoldIndex over the holds of `chapter` among all the talk's holds. */
export function currentLayerHold(holds: readonly Hold[], chapter: string | null, selectedHold: number | null, t: number): number {
  return chapterHoldIndex(holds.filter((h) => h.chapter === chapter), selectedHold, t);
}

/**
 * Whether `id` carries data-locked itself (its Layers row), else `fallback` when it has no row.
 * A selection's `locked` also counts a locked ancestor, which Unlock on the id cannot clear.
 */
export function isOwnLocked(layers: LayersState, id: string, fallback: boolean): boolean {
  return layers.rows.find((r) => r.id === id)?.locked ?? fallback;
}
