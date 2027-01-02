// The Layers panel's main side (D6.3b): probes the canvas for the current chapter's objects on
// boot, rebuild and chapter change, validates the page's snapshot and fills AppState['layers'];
// layers.select seeks to a hold that shows a hidden row before selecting it; layers.restack plans
// a row drop with stackPlan over the siblings the canvas reports, so a z-index is kept in step;
// layers.toggleHidden and layers.showAll hide rows on the canvas for this session only (D6.8),
// never in the talk.
import { ELEMENT_ID } from '@sage/app-core/build-protocol';
import type { EditOp, EditResult } from '@sage/app-core/edit-protocol';
import type { CanvasStackEntry } from '@sage/app-core/inspector-canvas';
import { domIndex, paintOrder, stackPlan, type StackPlan, type StackSibling } from '@sage/app-core/stack-plan';
import { HoldTimeline } from '@sage/app-core/transport';
import { chapterRows, rangeText, revealHold, visibleAt, type LayerObject, type LayerRow } from '@sage/app-core/layers';
import { z } from 'zod';
import type { AppState, Hold } from '../../shared/state.ts';
import { chapterHoldIndex, type LayerRowView } from '../../shared/state/layers.ts';
import type { Store } from '../state/store.ts';
import { NOT_EDITABLE_STATUS, PLAYING_STATUS, stackSiblings } from '../build/controller.ts';

export const MAX_LAYER_ROWS = 2000;
const MAX_LAYER_TEXT = 120; // code points of a name or snippet
const MAX_LAYER_WORD = 40; // chars of a tag or kind
const MAX_LAYER_ID = 256; // chars of a raw id; ELEMENT_ID is checked per row below

const id = z.string().max(MAX_LAYER_ID);
const text = z.string().refine((s) => Array.from(s).length <= MAX_LAYER_TEXT);
const word = z.string().max(MAX_LAYER_WORD);
const layerObject = z.object({
  id, parent: id.nullable(), tag: word, kind: word, name: text.nullable(), snippet: text,
  made: z.enum(['app', 'claude']).nullable(), locked: z.boolean(), z: z.number().finite().nullable(), positioned: z.boolean(),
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
  /** Hides exactly these ids on the canvas (view only); false when the page refused. */
  setHidden: (ids: readonly string[]) => Promise<boolean | undefined>;
  log: (text: string) => void;
  /** Whether the canvas takes edits now (a paused, editable talk). */
  editable: () => boolean;
  /** The element siblings of `id` as the canvas reports them (null when it cannot). */
  stack: (id: string) => Promise<CanvasStackEntry[] | null>;
  apply: (op: EditOp) => Promise<EditResult | undefined>;
}

export const RESTACK_TEXT_STATUS = 'Finish editing the text before restacking.';

/**
 * The painted index (0 is the back) that puts #id right above or below #over among `siblings`,
 * or undefined when either is not a sibling or they are the same.
 */
export function dropIndex(siblings: readonly StackSibling[], id: string, over: string, above: boolean): number | undefined {
  const painted = paintOrder(siblings).map((s) => s.id);
  const at = painted.indexOf(id), by = painted.indexOf(over);
  return at < 0 || by < 0 || at === by ? undefined : domIndex(at, by, above);
}

/** The selected hold's chapter; before the first hold, the chapter of the hold ahead. */
function chapterOf(s: AppState): string | null {
  const { holds, duration } = s.document;
  const held = holds.find((h) => h.index === s.playback.selectedHold);
  return (held ?? new HoldTimeline(holds, duration).next(s.playback.t) ?? holds[0])?.chapter ?? null;
}

const refused = (reason: string): StackPlan => ({ ok: false, reason });

/**
 * A sibling level (reverse document order) topmost first by stackPlan's paint order, so a drop
 * lands where dropIndex puts it.
 */
const byPaint = (list: readonly LayerRow[]): LayerRow[] => paintOrder([...list].reverse()).reverse();

/** The page can answer a probe: not playing, presenting or editing text. */
const canProbe = (s: AppState): boolean => !s.playback.playing && !s.present.running && s.editing.textEditing === null;

export class LayersController {
  private rows = new Map<string, LayerRow>();
  private holds: readonly Hold[] = [];
  private seen: { holds: readonly Hold[]; chapter: string | null; ready: boolean } | undefined;
  private generation = 0;
  private pending = false; // the last probe got no answer; retried when the page can probe again

  constructor(private readonly opts: LayersControllerOptions) {}

  /**
   * Refreshes on boot (new holds), on a chapter change, and after a probe the page did not answer
   * once it can probe again. A read-only talk has no editing overlay, so its Layers stay empty.
   */
  start(): () => void {
    return this.opts.store.subscribe((s) => {
      const chapter = chapterOf(s), prev = this.seen, ready = canProbe(s);
      this.seen = { holds: s.document.holds, chapter, ready };
      const retry = this.pending && ready && prev?.ready === false;
      if (prev && prev.holds === s.document.holds && prev.chapter === chapter && !retry) return;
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
    if (gen !== this.generation) return;
    this.pending = raw === null;
    if (raw === null) return;
    const objects = parseLayersSnapshot(raw, holds.length);
    if (!objects) { this.opts.log('layers: dropped a malformed snapshot from the page'); return; }
    const roots = objects.filter((o) => o.id === o.root && o.bits.includes('1')).map((o) => o.root);
    this.show(chapter, holds, chapterRows(objects, roots));
  }

  /** Selects a row, seeking first to a hold that shows it when it is hidden now. */
  async select(id: string, additive = false): Promise<void> {
    const row = this.rows.get(id);
    if (!row) throw new Error(`refused: ${id} is not in the Layers panel`);
    const { selectedHold, t } = this.opts.store.state.playback;
    const now = chapterHoldIndex(this.holds, selectedHold, t);
    if (!visibleAt(row, now)) {
      const i = revealHold(row, Math.max(now, 0));
      const to = i === undefined ? undefined : this.holds[i];
      if (to) this.opts.seekHold(to.index);
    }
    if (!additive) return this.opts.select(id);
    // Like a shift-click: an added row becomes the primary, a selected one is taken out.
    const current = this.opts.selectedIds();
    await this.opts.selectMany(current.includes(id) ? current.filter((m) => m !== id) : [id, ...current]);
  }

  /** Restacks #id right above or below #over (a row drop) as one undo step; false when refused. */
  async restack(id: string, over: string, above: boolean): Promise<boolean> {
    if (!this.canEdit()) return false;
    const entries = await this.opts.stack(id);
    const plan = entries ? this.plan(stackSiblings(entries), id, over, above) : refused('the canvas did not report its siblings');
    if (!plan.ok) return this.refuse(`Could not restack #${id}: ${plan.reason}`);
    if (!this.canEdit()) return false;
    return (await this.opts.apply(plan.op)) !== undefined;
  }

  private plan(siblings: StackSibling[], id: string, over: string, above: boolean): StackPlan {
    const missing = [id, over].find((m) => !siblings.some((s) => s.id === m));
    if (missing !== undefined) return refused(`#${missing} is not among the siblings`);
    const index = dropIndex(siblings, id, over, above);
    return index === undefined ? refused(`#${id} is already there`) : stackPlan(siblings, id, { index });
  }

  private canEdit(): boolean {
    const s = this.opts.store.state;
    if (s.playback.playing) return this.refuse(PLAYING_STATUS);
    if (!this.opts.editable()) return this.refuse(NOT_EDITABLE_STATUS);
    return s.editing.textEditing === null || this.refuse(RESTACK_TEXT_STATUS);
  }

  private refuse(status: string): false {
    this.opts.store.set('status', status);
    return false;
  }

  /** Hides a row on the canvas, or shows it again; nothing is written to the talk. */
  async toggleHidden(id: string): Promise<void> {
    if (!this.rows.has(id)) throw new Error(`refused: ${id} is not in the Layers panel`);
    const hidden = this.opts.store.state.layers.hidden;
    await this.setHidden(hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id]);
  }

  /** Shows every row hidden from the panel. */
  showAll(): Promise<void> { return this.setHidden([]); }

  private async setHidden(hidden: readonly string[]): Promise<void> {
    this.opts.store.update((s) => ({ ...s, layers: { ...s.layers, hidden } }));
    await this.pushHidden(hidden);
  }

  /** Sends the hidden ids to the canvas and logs when the page refuses them. */
  private async pushHidden(hidden: readonly string[]): Promise<void> {
    if ((await this.opts.setHidden(hidden)) === false) this.opts.log(`layers: the canvas did not hide ${hidden.join(', ')}`);
  }

  private show(chapter: string | null, holds: readonly Hold[], tree: readonly LayerRow[]): void {
    const numbers = holds.map((h) => h.index);
    const views: LayerRowView[] = [];
    const rows = new Map<string, LayerRow>();
    const walk = (list: readonly LayerRow[], parent: string | null): void => byPaint(list).forEach((r) => {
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
    const { hidden, chapter: was } = this.opts.store.state.layers;
    // Another chapter shows all again; within one, an id that left the rows is forgotten.
    const kept = was === chapter ? hidden.filter((h) => rows.has(h)) : [];
    this.opts.store.update((s) => ({ ...s, layers: { ...s.layers, chapter, rows: views, hidden: kept } }));
    if (kept.length !== hidden.length) void this.pushHidden(kept);
  }
}
