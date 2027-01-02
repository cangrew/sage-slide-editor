// Diagram editing: wires the feature into the app (its command handlers). The canvas enters and
// leaves drawings itself; the editing controller asks it to for the Edit menu items.
import type { App } from '../app.ts';

export function installDiagram(app: Pick<App, 'commands' | 'editing'>): void {
  app.commands
    .on('diagram.enterDrawing', () => app.editing.enterDrawing())
    .on('diagram.leaveDrawing', () => app.editing.leaveDrawing())
    .on('diagram.editPoints', (c) => app.editing.editPoints(c.done !== true));
}
