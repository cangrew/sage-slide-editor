// The overlay's API, called in the canvas film (CanvasEditing.swift). Every call is guarded:
// before canvas.js is injected, or while the film plays, they do nothing and report so.
import { z } from 'zod';
import type { ArrangeItem } from '@sage/app-core/arrange';
import {
  canvasCommand, canvasCommandValue, isCanvasMemberIds, MAX_CANVAS_ITEMS, parseCanvasMessage, parseCanvasStack,
  type CanvasFormat, type CanvasMessage, type CanvasObject, type CanvasStackEntry, type CanvasToolKind,
} from '@sage/app-core/inspector-canvas';
import type { SelectionItem } from '../../shared/state.ts';
import type { FilmHost } from '../films/film-host.ts';
import { CANVAS_OPTIONS } from './canvas-script.ts';

const objectOf = (v: unknown): CanvasObject | null => {
  if (typeof v !== 'object' || v === null) return null;
  const m = parseCanvasMessage({ kind: 'canvas', ...v });
  return m?.type === 'select' ? (m.object ?? null) : null;
};

const parsed = (json: unknown): unknown => {
  if (typeof json !== 'string') return null;
  try { return JSON.parse(json); } catch { return null; }
};

const objectFrom = (json: unknown): CanvasObject | null => objectOf(parsed(json));

// The page runs talk JS, so its items are checked like its selection messages: every member an
// object, at most MAX_CANVAS_ITEMS distinct element ids, no addresses; else the whole result is dropped.
const itemsFrom = (json: unknown): SelectionItem[] | null => {
  const list = parsed(json);
  if (!Array.isArray(list) || list.length > MAX_CANVAS_ITEMS) return null;
  const items = list.map(objectOf);
  return items.every((i) => i !== null) && isCanvasMemberIds(items.map((i) => i.id)) ? items : null;
};

/** Every selected member's info, as a JSON string (the page's items() only has boxes). */
const ITEMS_JS = 'JSON.stringify(SageCanvas.items().map((i) => SageCanvas.info(i.id)))';

// What arrange needs of each selected member: its CSS box, stage box, unit and whether it is in
// the page flow (a move makes it position:relative), as canvas.js drag does. NaN arrives as null and fails.
const ARRANGE_JS = `JSON.stringify(SageCanvas.items().map((i) => { const el = SageCanvas.el(i.id);
  return { ...i, rect: SageCanvas.rectOf(el), unit: SageCanvas.unit(el), ...(SageCanvas.inFlow(el) ? { position: 'relative' } : {}) }; }))`;
const num = z.number();
const arrangeSchema = z.array(z.object({
  id: z.string(), left: num, top: num, width: num, height: num, unit: num, movable: z.boolean(),
  rect: z.object({ x: num, y: num, w: num, h: num }), position: z.literal('relative').optional(),
})).max(MAX_CANVAS_ITEMS);

/** What selectMany left selected: the primary's object and every member's. */
export interface CanvasSelection {
  object: CanvasObject | null;
  items: SelectionItem[];
}

/** The page's primary and members, as [primary info JSON, items JSON]. */
const SELECTION_JS = `const id = SageCanvas.selection();
      return [id ? JSON.stringify(SageCanvas.info(id)) : null, ${ITEMS_JS}];`;

const selectionFrom = (r: unknown): CanvasSelection | null => {
  const items = Array.isArray(r) ? itemsFrom(r[1]) : null;
  return items && Array.isArray(r) ? { object: objectFrom(r[0]), items } : null;
};

export class CanvasBridge {
  constructor(private readonly film: FilmHost) {}

  /** Injects canvas.js (once per page load), enables it and restores `select` silently. */
  async enable(src: string, select: string | null): Promise<CanvasObject | null> {
    const body = `
      if (!window.SageCanvas) { (0, eval)(src); }
      if (!window.SageCanvas) return null;
      SageCanvas.enable(opts);
      const m = id ? SageCanvas.select(id, { silent: true }) : null;
      return m && m.id ? JSON.stringify(m) : null;`;
    return objectFrom(await this.safe(body, { src, id: select, opts: CANVAS_OPTIONS }));
  }

  disable(): void {
    void this.safe('if (window.SageCanvas) SageCanvas.disable(); return null;');
  }

  async select(id: string | null, silent = false): Promise<CanvasObject | null> {
    const body = 'if (!window.SageCanvas) return null; const m = SageCanvas.select(id, { silent }); return m && m.id ? JSON.stringify(m) : null;';
    return objectFrom(await this.safe(body, { id, silent }));
  }

  /** Selects the objects (ids or addresses; the first is the primary); null when the overlay is off. */
  async selectMany(ids: readonly string[], silent = false): Promise<CanvasSelection | null> {
    const body = `if (!window.SageCanvas || !SageCanvas.on || !SageCanvas.selectMany([...ids], { silent })) return null; ${SELECTION_JS}`;
    return selectionFrom(await this.safe(body, { ids, silent }));
  }

  /** What the page has selected now (its primary and every member); null when the overlay is off. */
  async selected(): Promise<CanvasSelection | null> {
    return selectionFrom(await this.safe(`if (!window.SageCanvas || !SageCanvas.on) return null; ${SELECTION_JS}`));
  }

  /** The selected objects (the set, else the one selection); empty when the overlay is off or the page's answer is bad. */
  async items(): Promise<SelectionItem[]> {
    return itemsFrom(await this.safe(`return window.SageCanvas && SageCanvas.on ? ${ITEMS_JS} : null;`)) ?? [];
  }

  /** The selected members' boxes for arrange; null when the overlay is off or the page's answer is bad. */
  async arrangeItems(): Promise<ArrangeItem[] | null> {
    const r = arrangeSchema.safeParse(parsed(await this.safe(`return window.SageCanvas && SageCanvas.on ? ${ARRANGE_JS} : null;`)));
    return r.success ? r.data : null;
  }

  /** Selects every object the canvas shows (it posts the selection); false when it did not, as before the page has selectAll (D1.3). */
  async selectAll(): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.on && SageCanvas.selectAll && SageCanvas.selectAll());')) === true;
  }

  async adopt(key: string, id: string): Promise<void> {
    await this.safe('return !!(window.SageCanvas && SageCanvas.adopt(key, id));', { key, id });
  }

  /** Offers a key to the overlay; false when it did not handle it. */
  async key(name: string, shift = false): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.on && SageCanvas.key(name, { shift }));', { name, shift })) === true;
  }

  /** 'inline' (applied to the selected range), 'element' (posted as a style message) or null. */
  async format(f: CanvasFormat): Promise<string | null> {
    const r = await this.safe('return window.SageCanvas && SageCanvas.on ? SageCanvas.format(cmd, value) : null;',
      { cmd: canvasCommand(f), value: canvasCommandValue(f) ?? null });
    return typeof r === 'string' ? r : null;
  }

  /** Ends in-place text editing and returns its change, unposted (null when nothing changed). */
  async takeText(): Promise<CanvasMessage | undefined> {
    const r = await this.safe('if (!window.SageCanvas || !SageCanvas.on) return null; const m = SageCanvas.takeText(); return m ? JSON.stringify(m) : null;');
    if (typeof r !== 'string') return undefined;
    try { return parseCanvasMessage({ kind: 'canvas', ...(JSON.parse(r) as object) }); } catch { return undefined; }
  }

  /** The id of the scene the canvas shows (where an insert goes), or null. */
  async activeRoot(): Promise<string | null> {
    const r = await this.safe('return window.SageCanvas && SageCanvas.on ? SageCanvas.activeRoot() : null;');
    return typeof r === 'string' ? r : null;
  }

  /** The element siblings of `id` with their z-index and position (for restacking), or null. */
  async stack(id: string): Promise<CanvasStackEntry[] | null> {
    const r = await this.safe('return window.SageCanvas && SageCanvas.on ? JSON.stringify(SageCanvas.stack(id)) : null;', { id });
    if (typeof r !== 'string') return null;
    try { return parseCanvasStack(JSON.parse(r)) ?? null; } catch { return null; }
  }

  /** The layers snapshot at `times` (D6.1), parsed but unchecked: main validates it. Null when the page cannot probe. */
  async layers(times: readonly number[]): Promise<unknown> {
    const body = 'if (!window.SageCanvas || !SageCanvas.layers) return null; const r = SageCanvas.layers([...times]); return r ? JSON.stringify(r) : null;';
    return parsed(await this.safe(body, { times }));
  }

  /** Arms a draw-to-place kind on the overlay (null disarms); false when the overlay is off. */
  async setTool(kind: CanvasToolKind | null): Promise<boolean> {
    return (await this.safe('if (!window.SageCanvas || !SageCanvas.on) return false; SageCanvas.setTool(kind); return true;', { kind })) === true;
  }

  /** Puts the caret into `id`'s text ('all' of it selected, or at the 'end'); false when refused. */
  async beginText(id: string, at: 'all' | 'end' = 'all'): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.on && SageCanvas.beginText(id, at));', { id, at })) === true;
  }

  /** canvas.js planGroup(ids): a live-DOM trial, the page's answer as it came (main checks it), or null. */
  async planGroup(ids: readonly string[]): Promise<unknown> {
    return parsed(await this.safe('return window.SageCanvas && SageCanvas.on ? JSON.stringify(SageCanvas.planGroup([...ids])) : null;', { ids }));
  }

  /** canvas.js planUngroup(id), unchecked like planGroup's. */
  async planUngroup(id: string): Promise<unknown> {
    return parsed(await this.safe('return window.SageCanvas && SageCanvas.on ? JSON.stringify(SageCanvas.planUngroup(id)) : null;', { id }));
  }

  private async safe(body: string, args: Record<string, unknown> = {}): Promise<unknown> {
    try { return await this.film.call(body, args); } catch { return null; }
  }
}
