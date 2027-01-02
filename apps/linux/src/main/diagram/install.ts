// Diagram editing: wires the feature into the app (its command handlers). Inert for now: the
// canvas does not enable drawings yet, so the handlers do nothing until C1.6b wires them.
import type { App } from '../app.ts';

export function installDiagram(app: Pick<App, 'commands'>): void {
  app.commands
    .on('diagram.enterDrawing', () => {})
    .on('diagram.leaveDrawing', () => {});
}
