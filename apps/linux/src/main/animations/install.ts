// The Animation pane and the preset catalog (Direct Building B6).
// Wires the feature into the app: its command handlers. The catalog loads in B6.1c.
import type { App } from '../app.ts';

export function installAnimations(app: App): void {
  const { store } = app;
  app.commands
    .on('animations.show', () => {
      if (!store.state.document.talk) return; // matches the menu item's enabled state
      app.window?.focus();
      store.patch('animations', { shown: store.state.animations.shown + 1 });
    })
    .on('animations.reload', () => undefined)
    .on('animations.select', (m) => store.patch('animations', { selectedId: m.id }));
}
