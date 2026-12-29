// The theme library, theme editor and font picker (Phase 7).
// Wires the feature into the app: command handlers, talk hooks, film followers.
import type { App } from '../app.ts';

export function installThemes(app: App): void {
  app.commands.on('themes.noop', () => {});
}
