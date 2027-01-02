// Layout tools: wires the feature into the app. Group and Ungroup run through the group
// controller; the align, distribute and match size commands have no handlers yet (D3.2b), so
// dispatching one reports it is not available. The menu is layout/menu.ts. The Layers panel's
// controller is wired here.
import { compose } from '@sage/app-core/build-protocol';
import { renameOp } from '@sage/app-core/edit-protocol';
import type { App } from '../app.ts';
import { GroupController } from './group-controller.ts';
import { LayersController } from './layers-controller.ts';

export function installLayout(app: App): void {
  const layers = new LayersController({
    store: app.store,
    probe: async (times) => (await app.canvas.overlay?.layers(times)) ?? null,
    seekHold: (index) => app.canvas.selectHold(index),
    select: (id) => app.editing.selectObject(id),
    selectMany: (ids) => app.editing.selectMany(ids),
    selectedIds: () => app.editing.selectedIds(),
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
  app.commands
    .on('layers.refresh', () => layers.refresh())
    .on('layers.select', (m) => layers.select(m.id, m.additive ?? false))
    .on('layers.restack', async (m) => { await layers.restack(m.id, m.over, m.above); })
    .on('layout.group', async () => { await groups.group(); })
    .on('layout.ungroup', async () => { await groups.ungroup(); })
    .on('layers.rename', async (m) => { await app.editing.apply(renameOp(m.id, m.name)); });
}
