// Layout tools: wires the feature into the app (the layout.* command handlers, the arrange
// controller, the group controller and the Layers panel's controller). layout.tool arms the
// canvas's draw-to-place tool (its place message goes to the build feature's insert). The menu
// is layout/menu.ts.
import { compose } from '@sage/app-core/build-protocol';
import type { App } from '../app.ts';
import { ArrangeController } from './arrange-controller.ts';
import { GroupController } from './group-controller.ts';
import { LayersController } from './layers-controller.ts';

export function installLayout(app: App): void {
  const sidecar = () => {
    const client = app.sidecar.current?.client;
    if (!client) throw new Error('the sidecar is not running');
    return client;
  };
  const arrange = new ArrangeController({
    store: app.store,
    editable: () => app.editing.editable,
    items: async () => (await app.canvas.overlay?.arrangeItems()) ?? null,
    apply: (op) => app.editing.apply(op),
  });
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
  const layers = new LayersController({
    store: app.store,
    probe: async (times) => (await app.canvas.overlay?.layers(times)) ?? null,
    seekHold: (index) => app.canvas.selectHold(index),
    select: (id) => app.editing.selectObject(id),
    selectMany: (ids) => app.editing.selectMany(ids),
    selectedIds: () => app.editing.selectedIds(),
    log: app.debug,
  });
  layers.start();
  // A rebuild with new holds refreshes through the holds trigger, and one that reloads the film
  // through the boot that follows, so only a rebuild that keeps the holds refreshes here.
  app.talk.addHooks({ rebuilt: (b) => { if (!b.holds) void layers.refresh(); } });
  app.commands
    .on('layout.align', async (m) => { await arrange.run({ kind: 'align', edge: m.edge, to: m.to }); })
    .on('layout.distribute', async (m) => { await arrange.run({ kind: 'distribute', axis: m.axis }); })
    .on('layout.matchSize', async (m) => { await arrange.run({ kind: 'match', dimension: m.dimension }); })
    .on('layout.group', async () => { await groups.group(); })
    .on('layout.ungroup', async () => { await groups.ungroup(); })
    .on('layers.refresh', () => layers.refresh())
    .on('layers.select', (m) => layers.select(m.id, m.additive ?? false))
    .on('layout.tool', (m) => app.editing.setTool(m.kind));
}
