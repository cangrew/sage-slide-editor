// The Layers pane's view model (D6.4): each element's animation count, and the chapter hold the
// canvas shows (rows hidden there are dimmed). Pure.
import { rowsForBeat } from '@sage/app-core/animation-model';
import { SpineSnapshot, type SpineChapter } from '@sage/app-core/inspector';
import type { Hold } from '../../../shared/state.ts';

const NO_CUES = { cues: [], digests: {} };

/** Build steps per element id, over every beat: the rows the Animation pane's Element mode lists. */
export function animationCounts(chapters: readonly SpineChapter[] | null): ReadonlyMap<string, number> {
  if (!chapters) return new Map();
  const spine = new SpineSnapshot(chapters);
  const ids = spine.refs.flatMap((ref) => rowsForBeat(spine, NO_CUES, ref).flatMap((r) => (r.sel?.startsWith('#') ? [r.sel.slice(1)] : [])));
  const counts = new Map<string, number>(); // built here and returned, never shared while filling
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

/**
 * The index among the chapter's holds of the one the canvas shows: the selected hold, else the
 * last one at or before t. -1 when none is (the rows are then not dimmed).
 */
export function currentLayerHold(holds: readonly Hold[], chapter: string | null, selectedHold: number | null, t: number): number {
  const own = holds.filter((h) => h.chapter === chapter);
  const held = own.findIndex((h) => h.index === selectedHold);
  if (held >= 0 || selectedHold !== null) return held;
  return own.reduce((last, h, i) => (h.at <= t ? i : last), -1);
}
