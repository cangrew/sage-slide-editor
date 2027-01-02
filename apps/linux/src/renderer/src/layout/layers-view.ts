// The Layers pane's view model (D6.4): each element's animation count. Pure. The chapter hold the
// canvas shows is currentLayerHold in shared/state/layers.ts, shared with the LayersController.
import { rowsForBeat } from '@sage/app-core/animation-model';
import { SpineSnapshot, type SpineChapter } from '@sage/app-core/inspector';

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
 * A row is dimmed when it is hidden at hold `now`. A hold past the ones the row was probed for
 * (a rebuild added one and the re-probe is in flight) dims nothing rather than every row.
 */
export function isDimmed(visible: readonly boolean[], now: number): boolean {
  return now >= 0 && now < visible.length && !visible[now];
}
