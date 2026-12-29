// The Claude pane and the Materials tab (Phase 6).
// Wires the feature into the app: command handlers, talk hooks, film followers.
import type { App } from '../app.ts';

export function installClaude(app: App): void {
  app.commands.on('claude.noop', () => {});
}
