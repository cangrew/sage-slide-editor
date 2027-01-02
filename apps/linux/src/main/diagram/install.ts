// Diagram editing: wires the feature into the app (its command handlers). Entering and leaving
// drawings stay inert until C1.6b; Reroute All and Reroute fix the stale connectors the canvas reports.
import type { App } from '../app.ts';

export function installDiagram(app: Pick<App, 'commands' | 'editing'>): void {
  app.commands
    .on('diagram.enterDrawing', () => {})
    .on('diagram.leaveDrawing', () => {})
    .on('diagram.rerouteAll', async () => { await app.editing.rerouteAll(); })
    .on('diagram.reroute', async (m) => { await app.editing.reroute(m.id); });
}
