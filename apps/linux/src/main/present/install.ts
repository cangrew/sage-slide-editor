// Presenting: audience and presenter windows, displays (Phase 8).
// Wires the feature into the app: command handlers, talk hooks, film followers.
import { Menu, type BrowserWindow } from 'electron';
import type { App } from '../app.ts';
import { displayMenuItems } from './menu.ts';
import { PresentationController } from './presentation.ts';

const controllers = new WeakMap<App, PresentationController>();

/** The app's presentation controller (the self-test drives it). */
export function presentationOf(app: App): PresentationController | undefined {
  return controllers.get(app);
}

export function installPresent(app: App): void {
  let controller: PresentationController | undefined;
  // Electron's screen module is ready once the app is; the controller is made on first use.
  const get = (): PresentationController => {
    if (!controller) {
      controller = new PresentationController(app);
      controllers.set(app, controller);
    }
    return controller;
  };
  app.commands
    .on('present.start', (m) => get().start(m.mode))
    .on('present.end', () => get().end())
    .on('present.attachMirror', (m) => get().attachMirror(m.webContentsId))
    .on('present.chooseDisplay', (m) => get().chooseDisplay(m.role, m.choice))
    .on('present.swapDisplays', () => get().swapDisplays())
    .on('present.toggleFront', () => get().toggleFront())
    .on('present.displaysMenu', (m) => popupDisplays(app, get().presenterWindow, m.x, m.y));

  app.talk.addHooks({ closed: () => controller?.filmChanged(undefined) });
  app.canvas.addFollower({ filmChanged: (film) => controller?.filmChanged(film?.holds) });
  let thumbs = app.store.state.thumbs;
  app.store.subscribe((s) => {
    if (s.thumbs === thumbs) return;
    thumbs = s.thumbs;
    controller?.refresh();
  });
  // Displays are listed in the Play menu before anything is presented.
  queueMicrotask(get);
}

function popupDisplays(app: App, win: BrowserWindow | undefined, x: number, y: number): void {
  if (!win || win.isDestroyed()) return;
  Menu.buildFromTemplate(displayMenuItems(app, app.store.state)).popup({ window: win, x, y });
}
