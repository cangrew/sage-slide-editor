// Layout tools: wires the feature into the app (the layout.* command handlers, the arrange and
// group controllers and the Layers panel's controller). The menu is layout/menu.ts, a Layers
// row's context menu layout/layer-menu.ts.
import { Menu } from 'electron';
import { compose } from '@sage/app-core/build-protocol';
import { renameOp } from '@sage/app-core/edit-protocol';
import type { App } from '../app.ts';
import { objectsHaveFocus } from '../build/clipboard.ts';
import { ArrangeController } from './arrange-controller.ts';
import { GroupController } from './group-controller.ts';
import { nextRenameRequest, openLayerMenu } from './layer-menu.ts';
import { LayersController } from './layers-controller.ts';

export function installLayout(app: App): void {
  const layers = new LayersController({
    store: app.store,
    probe: async (times) => (await app.canvas.overlay?.layers(times)) ?? null,
    seekHold: (index) => app.canvas.selectHold(index),
    select: (id) => app.editing.selectObject(id),
    selectMany: (ids) => app.editing.selectMany(ids),
    selectedIds: () => app.editing.selectedIds(),
    setHidden: async (ids) => app.canvas.overlay?.setHidden(ids),
    log: app.debug,
    editable: () => app.editing.editable,
    stack: async (id) => (await app.canvas.overlay?.stack(id)) ?? null,
    apply: (op) => app.editing.apply(op),
  });
  layers.start();
  // A rebuild with new holds refreshes through the holds trigger, and one that reloads the film
  // through the boot that follows, so only a rebuild that keeps the holds refreshes here.
  app.talk.addHooks({ rebuilt: (b) => { if (!b.holds) void layers.refresh(); } });
  const sidecar = () => {
    const client = app.sidecar.current?.client;
    if (!client) throw new Error('the sidecar is not running');
    return client;
  };
  const groups = new GroupController({
    store: app.store,
    editable: () => app.editing.editable,
    planGroup: async (ids) => (await app.canvas.overlay?.planGroup(ids)) ?? null,
    planUngroup: async (id) => (await app.canvas.overlay?.planUngroup(id)) ?? null,
    activeRoot: async () => (await app.canvas.overlay?.activeRoot()) ?? null,
    composeId: async (p) => compose(sidecar(), p),
    apply: (op) => app.editing.apply(op),
    selectAfterReload: (ids) => app.editing.selectAfterReload(ids[0] ?? '', false, ids),
  });
  const arrange = new ArrangeController({
    store: app.store,
    editable: () => app.editing.editable,
    items: async () => (await app.canvas.overlay?.arrangeItems()) ?? null,
    selectedIds: () => app.editing.selectedIds(),
    apply: (op) => app.editing.apply(op),
  });
  app.commands
    .on('layers.refresh', () => layers.refresh())
    .on('layers.select', (m) => layers.select(m.id, m.additive ?? false))
    .on('layers.restack', async (m) => { await layers.restack(m.id, m.over, m.above); })
    .on('layout.group', async () => { await groups.group(); })
    .on('layout.ungroup', async () => { await groups.ungroup(); })
    .on('layers.rename', async (m) => { await app.editing.apply(renameOp(m.id, m.name)); })
    .on('layout.align', async (m) => { await arrange.run({ kind: 'align', edge: m.edge, to: m.to }); })
    .on('layout.distribute', async (m) => { await arrange.run({ kind: 'distribute', axis: m.axis }); })
    .on('layout.matchSize', async (m) => { await arrange.run({ kind: 'match', dimension: m.dimension }); })
    // Ctrl+L is a plain accelerator, so a text field keeps it; a Layers padlock names its ids.
    .on('layout.lock', async (m) => { if (m.ids || await objectsHaveFocus()) await arrange.lock(m.locked, m.ids); })
    .on('layers.toggleHidden', (m) => layers.toggleHidden(m.id))
    .on('layers.showAll', () => layers.showAll())
    // Right-clicking a row selects it (no seek) unless it is already in the selection.
    .on('layers.menu', (m) => openLayerMenu(app, {
      selectedIds: () => app.editing.selectedIds(),
      select: (id) => app.editing.selectObject(id),
      popup: (items) => { if (app.window) Menu.buildFromTemplate(items).popup({ window: app.window }); },
    }, m.id))
    .on('layers.beginRename', (m) => {
      app.store.patch('layers', { renameRequest: nextRenameRequest(app.store.state, m.id) });
    });
}
