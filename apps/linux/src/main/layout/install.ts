// Layout tools: wires the feature into the app (the layout.* command handlers, the arrange
// controller and the Layers panel's controller). The menu is layout/menu.ts.
import type { App } from '../app.ts';
import { objectsHaveFocus } from '../build/clipboard.ts';
import { ArrangeController } from './arrange-controller.ts';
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
  });
  layers.start();
  // A rebuild with new holds refreshes through the holds trigger, and one that reloads the film
  // through the boot that follows, so only a rebuild that keeps the holds refreshes here.
  app.talk.addHooks({ rebuilt: (b) => { if (!b.holds) void layers.refresh(); } });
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
    .on('layout.align', async (m) => { await arrange.run({ kind: 'align', edge: m.edge, to: m.to }); })
    .on('layout.distribute', async (m) => { await arrange.run({ kind: 'distribute', axis: m.axis }); })
    .on('layout.matchSize', async (m) => { await arrange.run({ kind: 'match', dimension: m.dimension }); })
    // Ctrl+L is a plain accelerator, so a text field keeps it; a Layers padlock names its ids.
    .on('layout.lock', async (m) => { if (m.ids || await objectsHaveFocus()) await arrange.lock(m.locked, m.ids); });
}
