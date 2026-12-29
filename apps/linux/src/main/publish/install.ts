// Publish, export, site staging, settings and onboarding (Phase 7).
// Wires the feature into the app: command handlers, talk hooks, film followers.
import type { App } from '../app.ts';

export function installPublish(app: App): void {
  app.commands.on('publish.noop', () => {});
}
