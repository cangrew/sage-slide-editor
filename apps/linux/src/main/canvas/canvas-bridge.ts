// The overlay's API, called in the canvas film (CanvasEditing.swift). Every call is guarded:
// before canvas.js is injected, or while the film plays, they do nothing and report so.
import { z } from 'zod';
import {
  canvasCommand, canvasCommandValue, MAX_CANVAS_ITEMS, parseCanvasMessage, parseCanvasStack,
  type CanvasFormat, type CanvasMessage, type CanvasObject, type CanvasStackEntry,
} from '@sage/app-core/inspector-canvas';
import type { SelectionItem } from '../../shared/state.ts';
import type { FilmHost } from '../films/film-host.ts';
import { CANVAS_OPTIONS } from './canvas-script.ts';

const objectFrom = (json: unknown): CanvasObject | null => {
  if (typeof json !== 'string') return null;
  try {
    const m = parseCanvasMessage({ kind: 'canvas', ...(JSON.parse(json) as object) });
    return m?.type === 'select' ? (m.object ?? null) : null;
  } catch {
    return null;
  }
};

// The page runs talk JS, so the items it reports are checked like its messages.
const itemsSchema = z.array(z.object({
  id: z.string().min(1), left: z.number(), top: z.number(), width: z.number(), height: z.number(), movable: z.boolean(),
})).max(MAX_CANVAS_ITEMS);

const itemsFrom = (json: unknown): SelectionItem[] | null => {
  if (typeof json !== 'string') return null;
  try { return itemsSchema.parse(JSON.parse(json)); } catch { return null; }
};

/** What selectMany left selected: the primary's object and every member's box. */
export interface CanvasSelection {
  object: CanvasObject | null;
  items: SelectionItem[];
}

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
    const body = `if (!window.SageCanvas || !SageCanvas.on || !SageCanvas.selectMany([...ids], { silent })) return null;
      const id = SageCanvas.selection();
      return [id ? JSON.stringify(SageCanvas.info(id)) : null, JSON.stringify(SageCanvas.items())];`;
    const r = await this.safe(body, { ids, silent });
    const items = Array.isArray(r) ? itemsFrom(r[1]) : null;
    return items && Array.isArray(r) ? { object: objectFrom(r[0]), items } : null;
  }

  /** The selected objects' boxes (the set, else the one selection); empty when the overlay is off. */
  async items(): Promise<SelectionItem[]> {
    return itemsFrom(await this.safe('return window.SageCanvas && SageCanvas.on ? JSON.stringify(SageCanvas.items()) : null;')) ?? [];
  }

  /** Selects every object the canvas shows (it posts the selection); false when it did not. */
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

  /** Puts the caret into `id`'s text ('all' of it selected, or at the 'end'); false when refused. */
  async beginText(id: string, at: 'all' | 'end' = 'all'): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.on && SageCanvas.beginText(id, at));', { id, at })) === true;
  }

  private async safe(body: string, args: Record<string, unknown> = {}): Promise<unknown> {
    try { return await this.film.call(body, args); } catch { return null; }
  }
}
