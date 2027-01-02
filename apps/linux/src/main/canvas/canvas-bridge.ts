// The overlay's API, called in the canvas film (CanvasEditing.swift). Every call is guarded:
// before canvas.js is injected, or while the film plays, they do nothing and report so.
import { canvasCommand, canvasCommandValue, parseCanvasMessage, type CanvasFormat, type CanvasMessage, type CanvasObject } from '@sage/app-core/inspector-canvas';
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

/** Where a new part goes in the entered drawing (canvas.js diagramInfo). */
export interface DiagramInfo {
  scope: string;
  parent: string;
  centre: { x: number; y: number };
  /** The parent's user units per stage px. */
  scale: number;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const diagramInfoFrom = (json: unknown): DiagramInfo | null => {
  if (typeof json !== 'string') return null;
  try {
    const d = JSON.parse(json) as Partial<DiagramInfo> | null;
    const ok = typeof d?.scope === 'string' && typeof d.parent === 'string' && isNum(d.centre?.x) && isNum(d.centre?.y) && isNum(d.scale);
    return ok ? { scope: d.scope!, parent: d.parent!, centre: { x: d.centre!.x, y: d.centre!.y }, scale: d.scale! } : null;
  } catch {
    return null;
  }
};

export class CanvasBridge {
  constructor(private readonly film: FilmHost) {}

  /**
   * Injects canvas.js (once per page load), enables it and restores `select` silently, inside
   * the drawing `scope` when one was entered before the reload.
   */
  async enable(src: string, select: string | null, scope: string | null = null): Promise<CanvasObject | null> {
    const body = `
      if (!window.SageCanvas) { (0, eval)(src); }
      if (!window.SageCanvas) return null;
      SageCanvas.enable(opts);
      const m = id || scope ? SageCanvas.select(id, { silent: true, scope }) : null;
      return m && m.id ? JSON.stringify(m) : null;`;
    return objectFrom(await this.safe(body, { src, id: select, scope, opts: CANVAS_OPTIONS }));
  }

  disable(): void {
    void this.safe('if (window.SageCanvas) SageCanvas.disable(); return null;');
  }

  /** Selects `id`; a `scope` (a drawing's key, or null for none) is entered first. */
  async select(id: string | null, silent = false, scope?: string | null): Promise<CanvasObject | null> {
    const body = `if (!window.SageCanvas) return null;
      const m = SageCanvas.select(id, keep ? { silent } : { silent, scope });
      return m && m.id ? JSON.stringify(m) : null;`;
    return objectFrom(await this.safe(body, { id, silent, scope: scope ?? null, keep: scope === undefined }));
  }

  /** The entered drawing's insert context, or null outside one (or before canvas.js). */
  async diagramInfo(): Promise<DiagramInfo | null> {
    const r = await this.safe('if (!window.SageCanvas || !SageCanvas.on) return null; const d = SageCanvas.diagramInfo(); return d ? JSON.stringify(d) : null;');
    return diagramInfoFrom(r);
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

  private async safe(body: string, args: Record<string, unknown> = {}): Promise<unknown> {
    try { return await this.film.call(body, args); } catch { return null; }
  }
}
