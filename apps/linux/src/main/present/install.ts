// Presenting: audience and presenter windows, displays (Phase 8).
// Wires the feature into the app: command handlers, talk hooks, film followers.
import type { App } from '../app.ts';

export function installPresent(app: App): void {
  app.commands.on('present.noop', () => {});
}
