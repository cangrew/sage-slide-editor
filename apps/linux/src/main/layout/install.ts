// Layout tools: wires the feature into the app. The align, distribute and match size handlers
// arrive with D3.2b; the menu is layout/menu.ts. The Layers panel's controller is wired here.
import type { App } from '../app.ts';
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
  app.commands
    .on('layers.refresh', () => layers.refresh())
    .on('layers.select', (m) => layers.select(m.id, m.additive ?? false))
    .on('layers.restack', async (m) => { await layers.restack(m.id, m.over, m.above); });
}
