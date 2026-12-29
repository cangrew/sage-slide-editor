// Navigator thumbnails, the inspector's spine view and the transport (Phase 5).
// Wires the feature into the app: command handlers, the canvas film follower, the spine.
import { mkdirSync } from 'node:fs';
import { basename } from 'node:path';
import { Menu, type MenuItemConstructorOptions } from 'electron';
import { ThumbnailCache } from '@sage/app-core/thumbnail-cache';
import { filmPath } from '@sage/app-core/talk-folder';
import type { App } from '../app.ts';
import type { FilmRoots } from '../films/film-roots.ts';
import { beatMenuItems, type BeatMenuItem } from './beat-menu.ts';
import { ThumbnailStore, type ThumbServer } from './thumbnail-store.ts';
import { WindowRenderer } from './window-renderer.ts';

/** Serves one cache folder at a time as its own sage-film:// root. */
function rootServer(roots: FilmRoots): ThumbServer {
  let id: string | undefined;
  return {
    open(dir) {
      mkdirSync(dir, { recursive: true });
      const opened = roots.add(dir);
      id = opened;
      return (path, v) => roots.url(opened, basename(path), { v: String(v) });
    },
    close() {
      if (id) roots.remove(id);
      id = undefined;
    },
  };
}

export function installThumbs(app: App): void {
  const store = new ThumbnailStore({
    renderer: () => {
      const r = new WindowRenderer({ paths: app.opts.paths, router: app.films, log: app.opts.log });
      // The hidden window must not keep the app alive once the talk window is gone.
      app.window?.once('closed', () => { r.dispose(); store.close(); });
      return r;
    },
    server: rootServer(app.opts.appRoots),
    publish: (p) => app.store.patch('thumbs', p),
    log: app.opts.log,
    ...(app.opts.env['SAGE_THUMB_TRACE'] ? { trace: (t: string) => app.opts.log(`[thumbs] ${t}`) } : {}),
  });
  app.thumbnails = { url: (h) => store.url(h), requestAll: () => store.requestAll(), dispose: () => store.close() };

  app.canvas.addFollower({
    filmChanged(film) {
      const talk = app.talk.talk;
      if (!film || !talk) { store.close(); return; }
      store.setFilm({
        path: filmPath(talk), url: film.url(0, true),
        cacheDir: ThumbnailCache.directoryFor(talk, app.dirs.caches), holds: film.holds,
      });
    },
  });
  app.editing.edits.subscribe((e) => {
    const editError = e.lastError ?? null;
    if (app.store.state.thumbs.editError !== editError) app.store.patch('thumbs', { editError });
  });
  app.editing.onSpine((spine) => app.store.patch('thumbs', { spine: spine ? spine.chapters : null }));

  const hold = (index: number) => app.store.state.document.holds.find((h) => h.index === index);
  app.commands
    .on('thumbs.request', (m) => { const h = hold(m.index); if (h) store.request(h); })
    .on('thumbs.setCollapsed', (m) => {
      const rest = app.store.state.thumbs.collapsed.filter((s) => s !== m.section);
      app.store.patch('thumbs', { collapsed: m.collapsed ? [...rest, m.section] : rest });
    })
    .on('thumbs.beatMenu', (m) => {
      const h = hold(m.index);
      if (!h || !app.window) return;
      const items = beatMenuItems(h, app.editing.currentSpine, app.store.state.editing.canEdit);
      Menu.buildFromTemplate(items.map((i) => menuItem(app, i))).popup({ window: app.window });
    });
}

function menuItem(app: App, item: BeatMenuItem): MenuItemConstructorOptions {
  switch (item.kind) {
    case 'separator': return { type: 'separator' };
    case 'info': return { label: item.label, enabled: false };
    case 'action': {
      const op = item.op;
      return { label: item.label, enabled: op !== undefined, click: () => { if (op) void app.editing.apply(op); } };
    }
  }
}
