// Layout tools: wires the feature into the app. layout.tool arms the canvas's draw-to-place tool
// (its place message goes to the build feature's insert). The other layout.* commands have no
// handlers yet, so dispatching one reports it is not available: the arrange controller and its
// handlers arrive with D3.2b; the menu is layout/menu.ts.
import type { App } from '../app.ts';

export function installLayout(app: App): void {
  app.commands.on('layout.tool', (m) => app.editing.setTool(m.kind));
}
