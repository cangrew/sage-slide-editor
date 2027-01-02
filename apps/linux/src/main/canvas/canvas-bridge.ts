// The overlay's API, called in the canvas film (CanvasEditing.swift). Every call is guarded:
// before canvas.js is injected, or while the film plays, they do nothing and report so.
import { canvasCommand, canvasCommandValue, parseCanvasMessage, type CanvasFormat, type CanvasMessage, type CanvasObject } from '@sage/app-core/inspector-canvas';
import type { FilmHost } from '../films/film-host.ts';
import { CANVAS_OPTIONS } from './canvas-script.ts';

/** A select's object and the drawing scope it reports (null outside one). */
export interface CanvasPick { object: CanvasObject | null; scope: string | null }

const pickFrom = (json: unknown): CanvasPick | null => {
  if (typeof json !== 'string') return null;
  try {
    const m = parseCanvasMessage({ kind: 'canvas', ...(JSON.parse(json) as object) });
    return m?.type === 'select' ? { object: m.object ?? null, scope: m.scope ?? null } : null;
  } catch {
    return null;
  }
};

const objectFrom = (json: unknown): CanvasObject | null => pickFrom(json)?.object ?? null;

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
    return (await this.pick(id, silent))?.object ?? null;
  }

  /** Like select, with the scope the canvas is left in (a selection outside a drawing leaves it). */
  async pick(id: string | null, silent = false): Promise<CanvasPick | null> {
    const body = 'if (!window.SageCanvas) return null; const m = SageCanvas.select(id, { silent }); return m && m.id ? JSON.stringify(m) : null;';
    return pickFrom(await this.safe(body, { id, silent }));
  }

  async adopt(key: string, id: string): Promise<void> {
    await this.safe('return !!(window.SageCanvas && SageCanvas.adopt(key, id));', { key, id });
  }

  /** Offers a key to the overlay; false when it did not handle it. */
  async key(name: string, shift = false): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.on && SageCanvas.key(name, { shift }));', { name, shift })) === true;
  }

  /** Enters the selected drawing (or descends into the selected g) at its first part; true when it did. */
  async enterDrawing(): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.on && SageCanvas.opts.diagram && SageCanvas.descend());')) === true;
  }

  /** Leaves the entered drawing, selecting it when a part of it was selected. */
  async leaveDrawing(): Promise<void> {
    await this.safe('if (window.SageCanvas && SageCanvas.on) SageCanvas.leaveDiagram(); return null;');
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

  private async safe(body: string, args: Record<string, unknown> = {}): Promise<unknown> {
    try { return await this.film.call(body, args); } catch { return null; }
  }
}
