// The Layers panel's main side (D6.3b): probes the canvas for the current chapter's objects on
// boot, rebuild and chapter change, validates the page's snapshot and fills AppState['layers'];
// layers.select seeks to a hold that shows a hidden row before selecting it.
import { ELEMENT_ID } from '@sage/app-core/build-protocol';
import { chapterRows, rangeText, revealHold, visibleAt, type LayerObject, type LayerRow } from '@sage/app-core/layers';
import { z } from 'zod';
import type { AppState, Hold } from '../../shared/state.ts';
import type { LayerRowView } from '../../shared/state/layers.ts';
import type { Store } from '../state/store.ts';

export const MAX_LAYER_ROWS = 2000;
const MAX_LAYER_TEXT = 120; // code points of a name or snippet
const MAX_LAYER_WORD = 40; // chars of a tag or kind
const MAX_LAYER_ID = 256; // chars of a raw id; ELEMENT_ID is checked per row below

const id = z.string().max(MAX_LAYER_ID);
const text = z.string().refine((s) => Array.from(s).length <= MAX_LAYER_TEXT);
const word = z.string().max(MAX_LAYER_WORD);
const layerObject = z.object({
  id, parent: id.nullable(), tag: word, kind: word, name: text.nullable(), snippet: text,
  made: z.enum(['app', 'claude']).nullable(), locked: z.boolean(), z: z.number().finite().nullable(),
  root: id, bits: z.string().regex(/^[01]*$/),
});
const snapshotSchema = z.object({
  times: z.array(z.number().finite()),
  rows: z.array(layerObject).max(MAX_LAYER_ROWS),
});

const isElementId = (s: string): boolean => ELEMENT_ID.test(s);

/**
 * The page's layers snapshot as LayerObjects, or null when it is malformed or not for `count` times.
 * A row whose id or root is not an element id is left out, and a bad parent id makes it top level.
 */
export function parseLayersSnapshot(raw: unknown, count: number): LayerObject[] | null {
  const r = snapshotSchema.safeParse(raw);
  if (!r.success || r.data.rows.some((o) => o.bits.length !== count)) return null;
  return r.data.rows
    .filter((o) => isElementId(o.id) && isElementId(o.root))
    .map(({ name, made, z: zIndex, parent, ...o }) => ({
      ...o, parent: parent !== null && isElementId(parent) ? parent : null,
      name: name ?? '', z: zIndex ?? 0, ...(made === null ? {} : { made }),
    }));
}

export interface LayersControllerOptions {
  store: Store<AppState>;
  /** The canvas's layers(times) answer, unparsed; null when the page cannot probe now. */
  probe: (times: readonly number[]) => Promise<unknown>;
  seekHold: (index: number) => void;
  select: (id: string) => Promise<void>;
  selectMany: (ids: readonly string[]) => Promise<void>;
  selectedIds: () => string[];
  log: (text: string) => void;
}

const chapterOf = (s: AppState): string | null =>
  s.document.holds.find((h) => h.index === s.playback.selectedHold)?.chapter ?? null;

export class LayersController {
  private rows = new Map<string, LayerRow>();
  private holds: readonly Hold[] = [];
  private seen: { holds: readonly Hold[]; chapter: string | null; playing: boolean } | undefined;
  private generation = 0;

  constructor(private readonly opts: LayersControllerOptions) {}

  /** Refreshes on boot (new holds), on a chapter change and when playback stops on a new chapter. */
  start(): () => void {
    return this.opts.store.subscribe((s) => {
      const chapter = chapterOf(s), prev = this.seen, playing = s.playback.playing;
      this.seen = { holds: s.document.holds, chapter, playing };
      const stopped = prev?.playing === true && !playing && s.layers.chapter !== chapter;
      if (prev && prev.holds === s.document.holds && prev.chapter === chapter && !stopped) return;
      void this.refresh();
    });
  }

  /** Probes the current chapter and replaces the rows; a malformed snapshot is dropped. */
  async refresh(): Promise<void> {
    const gen = ++this.generation;
    const chapter = chapterOf(this.opts.store.state);
    if (chapter === null) return this.show(null, [], []);
    const holds = this.opts.store.state.document.holds.filter((h) => h.chapter === chapter);
    const raw = await this.opts.probe(holds.map((h) => h.at));
    if (raw === null || gen !== this.generation) return;
    const objects = parseLayersSnapshot(raw, holds.length);
    if (!objects) { this.opts.log('layers: dropped a malformed snapshot from the page'); return; }
    const roots = objects.filter((o) => o.id === o.root && o.bits.includes('1')).map((o) => o.root);
    this.show(chapter, holds, chapterRows(objects, roots));
  }

  /** Selects a row, seeking first to a hold that shows it when it is hidden now. */
  async select(id: string, additive = false): Promise<void> {
    const row = this.rows.get(id);
    if (!row) throw new Error(`refused: ${id} is not in the Layers panel`);
    const now = this.holds.findIndex((h) => h.index === this.opts.store.state.playback.selectedHold);
    if (!visibleAt(row, now)) {
      const i = revealHold(row, Math.max(now, 0));
      const to = i === undefined ? undefined : this.holds[i];
      if (to) this.opts.seekHold(to.index);
    }
    if (!additive) return this.opts.select(id);
    await this.opts.selectMany([...this.opts.selectedIds().filter((m) => m !== id), id]);
  }

  private show(chapter: string | null, holds: readonly Hold[], tree: readonly LayerRow[]): void {
    const numbers = holds.map((h) => h.index);
    const views: LayerRowView[] = [];
    const rows = new Map<string, LayerRow>();
    const walk = (list: readonly LayerRow[], parent: string | null): void => list.forEach((r) => {
      rows.set(r.id, r);
      views.push({
        id: r.id, parent, depth: r.depth, tag: r.tag, label: r.label, made: r.made ?? null, locked: r.locked,
        range: rangeText(r, numbers), visible: r.visible,
      });
      walk(r.children, r.id);
    });
    walk(tree, null);
    this.rows = rows;
    this.holds = holds;
    this.opts.store.update((s) => ({
      ...s, layers: { chapter, rows: views, hidden: s.layers.chapter === chapter ? s.layers.hidden : [] },
    }));
  }
}
