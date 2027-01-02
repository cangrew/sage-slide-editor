// Layout tools: wires the feature into the app. Inert for now: the layout.* commands have no
// handlers yet, so dispatching one reports it is not available. The arrange controller and its
// handlers arrive with D3.2b; the menu is layout/menu.ts.
import type { App } from '../app.ts';

export function installLayout(_app: App): void {
  // Nothing to wire yet.
}
