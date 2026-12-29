// The audience window (KeyableWindow in Presentation.swift): a frameless window showing the
// film directly, with the film preload and partition, and how both presenting windows sit on
// their displays (applyChrome and relayout).
import { BrowserWindow } from 'electron';
import { FILM_PARTITION, guardFilm, preloadPath, type WindowPaths } from '../window.ts';
import type { Frames, Rect } from './displays.ts';

export function createAudienceWindow(paths: WindowPaths, frame: Rect, title: string): BrowserWindow {
  const win = new BrowserWindow({
    ...frame, title, show: false, frame: false, backgroundColor: '#000000', autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath(paths, 'film'), partition: FILM_PARTITION,
      contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
      backgroundThrottling: false, spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);
  guardFilm(win.webContents);
  return win;
}

/**
 * The film covers its own display, full screen and above everything; sharing a display with the
 * presenter it stays at the normal level so the presenter window can come in front.
 */
export function applyPlacement(audience: BrowserWindow, presenter: BrowserWindow, frames: Frames): void {
  if (audience.isDestroyed() || presenter.isDestroyed()) return;
  if (audience.isFullScreen()) audience.setFullScreen(false);
  audience.setBounds(frames.audience);
  presenter.setBounds(frames.presenter);
  if (frames.shared) {
    audience.setAlwaysOnTop(false);
  } else {
    audience.setFullScreen(true);
    audience.setAlwaysOnTop(true, 'screen-saver');
  }
}

/** Shows both, the film in front with the keys (Mac: pw.orderFront, aw.makeKeyAndOrderFront). */
export function showPresenting(audience: BrowserWindow, presenter: BrowserWindow): void {
  if (audience.isDestroyed() || presenter.isDestroyed()) return;
  presenter.show();
  audience.show();
  audience.moveTop();
  audience.focus();
}

/** Brings `front` above the other presenting window and gives it the keys. */
export function bringToFront(front: BrowserWindow): void {
  if (front.isDestroyed()) return;
  front.show();
  front.moveTop();
  front.focus();
}
