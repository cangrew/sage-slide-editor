// Navigator thumbnails, the inspector's spine view and the transport (Phase 5).
// Wires the feature into the app: command handlers, talk hooks, film followers.
import type { App } from '../app.ts';

export function installThumbs(app: App): void {
  app.commands.on('thumbs.noop', () => {});
}
