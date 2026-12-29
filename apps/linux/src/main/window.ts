// The talk window: the React app, with the canvas film inside it as a <webview>. Webviews may
// only be the app's own films: every attach gets the film preload and partition forced, and
// anything else (node integration, another preload, a non-film URL) is refused.
import { join } from 'node:path';
import { BrowserWindow, shell, type WebContents } from 'electron';
import { FILM_SCHEME } from '../shared/film.ts';

export const FILM_PARTITION = 'film';
const MIN_WIDTH = 1100, MIN_HEIGHT = 680;

export interface WindowPaths {
  preloadDir: string;
  rendererUrl: string | undefined;
  rendererFile: string;
}

export function preloadPath(paths: WindowPaths, name: 'app' | 'film'): string {
  return join(paths.preloadDir, `${name}.cjs`);
}

/** A renderer view: 'talk' is the talk window; features add their own (themes, settings, presenter). */
export type AppView = 'talk' | 'themes' | 'settings' | 'presenter';

export interface AppWindowOptions {
  view: AppView;
  width: number;
  height: number;
  minWidth?: number;
  minHeight?: number;
  title: string;
  show?: boolean;
  parent?: BrowserWindow;
  /** Extra BrowserWindow options (x, y, frame, ...). */
  extra?: Electron.BrowserWindowConstructorOptions;
}

export function createTalkWindow(paths: WindowPaths, show = true): BrowserWindow {
  return createAppWindow(paths, { view: 'talk', width: 1440, height: 900, minWidth: MIN_WIDTH, minHeight: MIN_HEIGHT, title: 'SAGE Talk', show });
}

/** A window of the React app showing `view` (?view=...), with the app preload and film webviews. */
export function createAppWindow(paths: WindowPaths, o: AppWindowOptions): BrowserWindow {
  const win = new BrowserWindow({
    width: o.width, height: o.height, minWidth: o.minWidth ?? 400, minHeight: o.minHeight ?? 300,
    title: o.title, show: false, backgroundColor: '#1e1e1e', ...(o.parent ? { parent: o.parent } : {}), ...o.extra,
    webPreferences: {
      preload: preloadPath(paths, 'app'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: true, spellcheck: false,
    },
  });
  guardWebContents(win.webContents);
  win.webContents.on('will-attach-webview', (event, prefs, params) => {
    if (!params['src']?.startsWith(`${FILM_SCHEME}://`) && params['src'] !== 'about:blank') { event.preventDefault(); return; }
    prefs.preload = preloadPath(paths, 'film');
    prefs.partition = FILM_PARTITION;
    prefs.nodeIntegration = false;
    prefs.nodeIntegrationInSubFrames = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
    prefs.backgroundThrottling = false;
  });
  win.webContents.on('did-attach-webview', (_e, wc) => guardFilm(wc));
  if (paths.rendererUrl) void win.loadURL(`${paths.rendererUrl}?view=${o.view}`);
  else void win.loadFile(paths.rendererFile, { query: { view: o.view } });
  if (o.show ?? true) win.once('ready-to-show', () => win.show());
  return win;
}

/** The app's pages never navigate away or open windows; links go to the default browser. */
export function guardWebContents(wc: WebContents): void {
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => { if (url !== wc.getURL()) e.preventDefault(); });
}

/** A film may navigate only between film URLs (reloads, ?t=), and never opens windows or goes fullscreen. */
export function guardFilm(wc: WebContents): void {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e, url) => { if (!url.startsWith(`${FILM_SCHEME}://`)) e.preventDefault(); });
  wc.on('enter-html-full-screen', () => { void wc.executeJavaScript('document.fullscreenElement && document.exitFullscreen()', true).catch(() => {}); });
}
