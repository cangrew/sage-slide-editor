// The thumbnail renderer's film: a hidden 960x540 window that never shows or takes focus, with
// the film preload and partition, never throttled in the background. Nothing waits for
// requestAnimationFrame: T.seek renders synchronously, the fingerprint reads computed style,
// and capturePage asks for a fresh frame itself.
import { BrowserWindow } from 'electron';
import { FilmHost } from '../films/film-host.ts';
import type { FilmRouter } from '../films/film-router.ts';
import { FILM_PARTITION, guardFilm, preloadPath, type WindowPaths } from '../window.ts';
import { FINGERPRINT_JS } from './fingerprint.ts';
import type { ThumbRenderer } from './thumbnail-store.ts';

const WIDTH = 960, HEIGHT = 540;
const PAINT_TIMEOUT_MS = 250;

/** Resolves after two animation frames (the second follows a paint), or the timeout. */
const PAINTED_JS = `await new Promise((resolve) => {
  let done = false;
  const finish = () => { if (!done) { done = true; resolve(); } };
  requestAnimationFrame(() => requestAnimationFrame(finish));
  setTimeout(finish, ${PAINT_TIMEOUT_MS});
});
return true;`;

export interface WindowRendererOptions {
  paths: WindowPaths;
  router: FilmRouter;
  log: (text: string) => void;
}

export class WindowRenderer implements ThumbRenderer {
  private win: BrowserWindow | undefined;
  private host: FilmHost | undefined;
  private hash: string | undefined;
  /** Once disposed (the talk window closed), no new hidden window is ever made. */
  private disposed = false;

  constructor(private readonly opts: WindowRendererOptions) {}

  private create(): FilmHost {
    const win = new BrowserWindow({
      width: WIDTH, height: HEIGHT, useContentSize: true, show: false, frame: false, skipTaskbar: true,
      focusable: false, resizable: false, paintWhenInitiallyHidden: true, backgroundColor: '#000000',
      webPreferences: {
        preload: preloadPath(this.opts.paths, 'film'), partition: FILM_PARTITION,
        contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false,
      },
    });
    guardFilm(win.webContents);
    const host = new FilmHost(win.webContents, 'thumbnails');
    host.events.loadError = (m) => this.opts.log(`thumbs: ${m}`);
    this.opts.router.add(host);
    win.on('closed', () => {
      this.opts.router.remove(host);
      if (this.win === win) { this.win = undefined; this.host = undefined; this.hash = undefined; }
    });
    this.win = win;
    this.host = host;
    return host;
  }

  async ensure(url: string, hash: string): Promise<boolean> {
    if (this.disposed) return false;
    const host = this.host?.alive ? this.host : this.create();
    if (this.hash === hash) return true;
    host.load(url);
    if (!(await host.waitUntilReady())) return false;
    this.hash = hash;
    return true;
  }

  async fingerprint(at: number): Promise<string> {
    const r = await this.host?.call(FINGERPRINT_JS, { at });
    return typeof r === 'string' ? r : '';
  }

  async snapshot(width: number): Promise<Buffer | undefined> {
    const host = this.host;
    if (!host) return undefined;
    // capturePage returns the last painted frame: let the seek's frame paint first.
    await host.call(PAINTED_JS);
    return host.snapshot(width);
  }

  dispose(): void {
    this.disposed = true;
    const w = this.win;
    this.win = undefined;
    this.host = undefined;
    this.hash = undefined;
    if (w && !w.isDestroyed()) w.destroy();
  }
}
