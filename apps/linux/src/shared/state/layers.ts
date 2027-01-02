// The Layers navigator tab (D6b).
// This feature's slice of AppState (AppState['layers']): the current chapter's objects as a
// stacking-order tree, flattened into rows, and the ids the user hid in the panel. Plain data
// only: the main process builds it from the canvas layers probe after validating it (D6.3b).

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
}

export const initialLayers: LayersState = { chapter: null, rows: [], hidden: [] };
