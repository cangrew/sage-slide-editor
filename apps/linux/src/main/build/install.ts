// Direct building: wires the feature into the app (its command handlers, and the overlay's
// Delete). The Insert menu is build/menu.ts; the toolbar arrives with a later build step.
import { addAsset, compose, element } from '@sage/app-core/build-protocol';
import { Menu, type MenuItemConstructorOptions } from 'electron';
import type { App } from '../app.ts';
import type { Command } from '../../shared/commands.ts';
import { SidecarError } from '@sage/app-core/sidecar-client';
import type { PlaceMessage } from '../canvas/editing-controller.ts';
import { contextMenuItems, menuShown, type ContextMenuItem } from './context-menu.ts';
import { ObjectClipboard, objectsHaveFocus, systemClipboardPng } from './clipboard.ts';
import { BuildController } from './controller.ts';
import { chooseImage, electronImageFiles } from './images.ts';

const features = new WeakMap<App, BuildController>();

/** The installed feature (the self-test drives it directly). */
export function buildFeature(app: App): BuildController {
  const f = features.get(app);
  if (!f) throw new Error('the build feature is not installed');
  return f;
}

/** Sends a finished draw to the arrow path (tail and head) or the box path. */
export function routePlace(build: Pick<BuildController, 'placeArrow' | 'placeAt'>, p: PlaceMessage): Promise<boolean> {
  return p.tool === 'arrow' ? build.placeArrow(p.root, p) : build.placeAt(p.tool, p.root, p.box);
}

export function installBuild(app: App): void {
  const sidecar = () => {
    const client = app.sidecar.current?.client;
    if (!client) throw new Error('the sidecar is not running');
    return client;
  };
  const files = electronImageFiles(() => app.window);
  const clipboard = new ObjectClipboard();
  const build = new BuildController({
    store: app.store,
    editable: () => app.editing.editable,
    compose: async (p) => compose(sidecar(), p),
    composeInsert: async (p) => compose(sidecar(), p),
    composeDuplicate: async (p) => compose(sidecar(), p),
    // A missing sidecar rejects as notRunning, so the selection fetch does not log it.
    element: (id) => {
      const client = app.sidecar.current?.client;
      return client ? element(client, id) : Promise.reject(new SidecarError({ kind: 'notRunning' }));
    },
    log: app.opts.log,
    clipboard,
    activeRoot: async () => (await app.canvas.overlay?.activeRoot()) ?? null,
    stack: async (id) => (await app.canvas.overlay?.stack(id)) ?? null,
    saveText: () => app.editing.saveCanvasText(),
    selectAfterReload: (id, text) => app.editing.selectAfterReload(id, text),
    apply: (op) => app.editing.apply(op),
    chooseImage: (title) => chooseImage(files, (p) => addAsset(sidecar(), p), title),
    addAsset: (p) => addAsset(sidecar(), p),
    systemImage: systemClipboardPng,
  });
  features.set(app, build);
  build.watchSelection();
  app.editing.onDelete((ids) => { void build.delete(ids); });
  app.editing.onPlace((p) => { void routePlace(build, p); });
  app.editing.onDrop((raw) => { void build.drop(raw); });
  // Shown at the pointer, and only for the current selection: talk JS could post a menu for another id.
  app.editing.onMenu((msg) => {
    const s = app.store.state;
    if (!app.window || !menuShown(msg, s)) return;
    // The popup does not block, so each click checks again that the selection is still the one shown.
    const run = (cmd: Command) => { if (menuShown(msg, app.store.state)) void app.dispatch(cmd); };
    Menu.buildFromTemplate(contextMenuItems(s, clipboard.get() !== null).map((i) => menuItem(run, i))).popup({ window: app.window });
  });

  app.commands
    .on('build.insert', async (m) => { await build.insert(m.kind); })
    .on('build.delete', async () => { await build.delete(); })
    // Ctrl+D is a plain accelerator, so a text field or another window with the focus keeps it.
    .on('build.duplicate', async () => { if (await objectsHaveFocus()) await build.duplicate(); })
    .on('build.arrange', async (m) => { await build.arrange(m.to); })
    .on('build.insertImage', async () => { await build.insertImage(); })
    .on('build.replaceImage', async () => { await build.replaceImage(); })
    .on('edit.cut', async () => { await build.cut(); })
    .on('edit.copy', async () => { await build.copy(); })
    .on('edit.paste', async () => { await build.paste(); });
}

function menuItem(run: (cmd: Command) => void, item: ContextMenuItem): MenuItemConstructorOptions {
  switch (item.kind) {
    case 'separator': return { type: 'separator' };
    case 'submenu': return { label: item.label, submenu: item.items.map((i) => menuItem(run, i)) };
    case 'action': {
      const cmd = item.command;
      return { label: item.label, enabled: item.enabled, click: () => { if (cmd) run(cmd); } };
    }
  }
}
