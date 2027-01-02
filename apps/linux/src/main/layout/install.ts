// Layout tools: wires the feature into the app (the layout.* command handlers and the arrange
// controller). The menu is layout/menu.ts.
import type { App } from '../app.ts';
import { ArrangeController } from './arrange-controller.ts';

export function installLayout(app: App): void {
  const arrange = new ArrangeController({
    store: app.store,
    editable: () => app.editing.editable,
    items: async () => (await app.canvas.overlay?.arrangeItems()) ?? null,
    apply: (op) => app.editing.apply(op),
  });
  app.commands
    .on('layout.align', async (m) => { await arrange.run({ kind: 'align', edge: m.edge, to: m.to }); })
    .on('layout.distribute', async (m) => { await arrange.run({ kind: 'distribute', axis: m.axis }); })
    .on('layout.matchSize', async (m) => { await arrange.run({ kind: 'match', dimension: m.dimension }); });
}
