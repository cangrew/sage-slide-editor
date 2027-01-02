// The overlay's API, called in the canvas film (CanvasEditing.swift). Every call is guarded:
// before canvas.js is injected, or while the film plays, they do nothing and report so.
import type { EditOp } from '@sage/app-core/edit-protocol';
import {
  canvasCommand, canvasCommandValue, canvasMessageEditOp, parseCanvasMessage, parseCanvasStack,
  type CanvasFormat, type CanvasMessage, type CanvasObject, type CanvasStackEntry,
} from '@sage/app-core/inspector-canvas';
import type { FilmHost } from '../films/film-host.ts';
import { CANVAS_OPTIONS } from './canvas-script.ts';

/** A head path for insertSvgElement: its svg or g parent (an id or address) and its attributes. */
export interface HeadInsert { parent: string; attrs: Record<string, string> }
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStrings = (v: unknown): boolean => isRecord(v) && Object.values(v).every((x) => typeof x === 'string');

const objectFrom = (json: unknown): CanvasObject | null => {
  if (typeof json !== 'string') return null;
  try {
    const m = parseCanvasMessage({ kind: 'canvas', ...(JSON.parse(json) as object) });
    return m?.type === 'select' ? (m.object ?? null) : null;
  } catch {
    return null;
  }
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

  /**
   * The edit that writes `attrs` (null removes) on connector `id` with its d, and its heads' d,
   * redrawn for them (one batch, so one undo); 'off' while the overlay is off, null when it
   * cannot be routed. The page is put back as it was: the rebuild redraws it.
   */
  async route(id: string, attrs: Record<string, string | number | null>): Promise<EditOp | 'off' | null> {
    const body = `
      const C = window.SageCanvas;
      if (!C || !C.on) return 'off';
      const path = C.el(id);
      if (!path || !C.wires.model(path)) return null;
      const put = (el, a) => { for (const [n, v] of Object.entries(a)) v === null ? el.removeAttribute(n) : el.setAttribute(n, String(v)); };
      const old = Object.fromEntries(Object.keys(attrs).map((n) => [n, path.getAttribute(n)]));
      const heads = [...document.querySelectorAll('path[data-head-of]')].map((h) => [h, { d: h.getAttribute('d') }]);
      let d, moved;
      try { put(path, attrs); d = C.wires.routeOf(path); moved = d ? C.followHeads(path, d) : []; }
      finally { put(path, old); heads.forEach(([h, a]) => put(h, a)); }
      return d ? JSON.stringify({ d, heads: moved }) : null;`;
    const r = await this.safe(body, { id, attrs });
    if (r === 'off') return 'off';
    if (typeof r !== 'string') return null;
    try {
      // checked as a wire message, since the page runs talk JS (end only names a dragged end; the edit does not use it)
      const { d, heads } = JSON.parse(r) as { d: unknown; heads: unknown };
      const m = parseCanvasMessage({ kind: 'canvas', type: 'wire', id, end: 'to', attrs: { ...attrs, d }, heads });
      return (m && canvasMessageEditOp(m)) ?? null;
    } catch { return null; }
  }

  /** The connector attributes that attach plain path `id` where it is drawn (canvas.js attachGuess), or null. */
  attachGuess(id: string): Promise<Record<string, string> | null> {
    return this.ask('attachGuess(id)', { id }, (v): v is Record<string, string> => isStrings(v));
  }

  /** A new head for connector `id`'s end ({parent, attrs} for insertSvgElement), or null. */
  headInsert(id: string, end: 'from' | 'to'): Promise<HeadInsert | null> {
    return this.ask('headInsert(id, end)', { id, end }, (v): v is HeadInsert => isRecord(v) && typeof v.parent === 'string' && isStrings(v.attrs));
  }

  /** The id or address of connector `id`'s head at end, or null when it has none. */
  headKey(id: string, end: 'from' | 'to'): Promise<string | null> {
    return this.ask('headKey(id, end)', { id, end }, (v): v is string => typeof v === 'string');
  }

  /** SageCanvas.<call>'s answer when it has the checked shape (the page runs talk JS), else null. */
  private async ask<T>(call: string, args: Record<string, unknown>, ok: (v: unknown) => v is T): Promise<T | null> {
    const r = await this.safe(`return window.SageCanvas && SageCanvas.on ? JSON.stringify(SageCanvas.${call}) : null;`, args);
    try { const v: unknown = typeof r === 'string' ? JSON.parse(r) : null; return ok(v) ? v : null; } catch { return null; }
  }

  /** Puts the caret into `id`'s text ('all' of it selected, or at the 'end'); false when refused. */
  async beginText(id: string, at: 'all' | 'end' = 'all'): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.on && SageCanvas.beginText(id, at));', { id, at })) === true;
  }

  private async safe(body: string, args: Record<string, unknown> = {}): Promise<unknown> {
    try { return await this.film.call(body, args); } catch { return null; }
  }
}
