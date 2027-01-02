// Layout tools: wires the feature into the app. Group and Ungroup run through the group
// controller, and layout.tool arms the canvas's draw-to-place tool (its place message goes to
// the build feature's insert). The align, distribute and match size commands have no handlers
// yet (D3.2b), so dispatching one reports it is not available. The menu is layout/menu.ts.
import { compose } from '@sage/app-core/build-protocol';
import type { App } from '../app.ts';
import { GroupController } from './group-controller.ts';

export function installLayout(app: App): void {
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
    .on('layout.group', async () => { await groups.group(); })
    .on('layout.ungroup', async () => { await groups.ungroup(); })
    .on('layout.tool', (m) => app.editing.setTool(m.kind));
}
