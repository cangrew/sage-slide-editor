// The overlay's API, called in the canvas film (CanvasEditing.swift). Every call is guarded:
// before canvas.js is injected, or while the film plays, they do nothing and report so.
import {
  canvasCommand, canvasCommandValue, parseCanvasMessage, parseCanvasStack,
  type CanvasFormat, type CanvasMessage, type CanvasObject, type CanvasStackEntry,
} from '@sage/app-core/inspector-canvas';
import type { LoweredCall } from '@sage/app-core/preset-protocol';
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

  /** Puts the caret into `id`'s text ('all' of it selected, or at the 'end'); false when refused. */
  async beginText(id: string, at: 'all' | 'end' = 'all'): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.on && SageCanvas.beginText(id, at));', { id, at })) === true;
  }

  /** Plays lowered anim calls on the element `key` names, without touching the film; true when started. */
  async preview(key: string, calls: readonly LoweredCall[], loop = false): Promise<boolean> {
    const body = 'return !!(window.SageCanvas && SageCanvas.on && SageCanvas.preview(key, calls, { loop }));';
    return (await this.safe(body, { key, calls, loop })) === true;
  }

  /** Ends a running preview; true when one was running. */
  async stopPreview(): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.stopPreview && SageCanvas.stopPreview());')) === true;
  }

  private async safe(body: string, args: Record<string, unknown> = {}): Promise<unknown> {
    try { return await this.film.call(body, args); } catch { return null; }
  }
}
