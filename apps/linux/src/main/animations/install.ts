// The Animation pane and the preset catalog (Direct Building B6).
// Wires the feature into the app: its command handlers, and the catalog, loaded through
// presetService on talk open and sidecar restart and cleared on talk close.
import { describeEditError } from '@sage/app-core/fonts';
import { presetService, type PresetSummary } from '@sage/app-core/preset-protocol';
import type { App } from '../app.ts';
import type { PresetCardView } from '../../shared/state/animations.ts';

export function installAnimations(app: App): void {
  const { store } = app;
  const catalog = catalogLoader(app);
  app.talk.addHooks({
    opened: (_talk, film) => { if (film.readOnly) catalog.clear(); else void catalog.load(); },
    restarted: () => { if (store.state.document.talk) void catalog.load(); },
    closed: () => catalog.clear(),
  });
  app.commands
    .on('animations.show', () => {
      if (!store.state.document.talk) return; // matches the menu item's enabled state
      app.window?.focus();
      store.patch('animations', { shown: store.state.animations.shown + 1 });
    })
    .on('animations.reload', () => catalog.load())
    .on('animations.select', (m) => store.patch('animations', { selectedId: m.id }));
}

const card = (p: PresetSummary): PresetCardView => ({
  id: p.id, name: p.name, category: p.category, scope: p.scope, description: p.description ?? null,
});

/** Fills the slice from presets.list; a reply that a later load or clear superseded is dropped. */
function catalogLoader(app: App): { load(): Promise<void>; clear(): void } {
  const { store } = app;
  let generation = 0;
  return {
    async load() {
      const gen = ++generation;
      const client = app.sidecar.current?.client;
      if (!client) { store.patch('animations', { loading: false, status: 'The sidecar is not running.' }); return; }
      store.patch('animations', { loading: true, status: null });
      try {
        const { presets } = await presetService(client).listPresets();
        if (gen === generation) store.patch('animations', { catalog: presets.map(card), loading: false });
      } catch (e) {
        if (gen === generation) store.patch('animations', { loading: false, status: describeEditError(e) });
      }
    },
    clear() {
      generation++;
      store.patch('animations', { catalog: [], selectedId: null, loading: false, status: null, previewing: null });
    },
  };
}
