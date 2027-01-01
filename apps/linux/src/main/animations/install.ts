// The Animation pane and the preset catalog (Direct Building B6).
// Wires the feature into the app: its command handlers, and the catalog, loaded through
// presetService on talk open and sidecar restart and cleared on talk close or a read-only film.
import { describeEditError } from '@sage/app-core/fonts';
import { presetService, type PresetSummary } from '@sage/app-core/preset-protocol';
import type { App } from '../app.ts';
import type { PresetCardView } from '../../shared/state/animations.ts';
import { installAnimationEdits } from './animations-controller.ts';

export function installAnimations(app: App): void {
  const { store } = app;
  const catalog = catalogLoader(app);
  app.talk.addHooks({
    opened: (_talk, film) => catalog.open(!film.readOnly),
    restarted: () => void catalog.load(),
    closed: () => catalog.open(false),
  });
  app.commands
    .on('animations.show', () => {
      if (!store.state.document.talk) return; // matches the menu item's enabled state
      app.window?.focus();
      store.patch('animations', { shown: store.state.animations.shown + 1 });
    })
    .on('animations.reload', () => catalog.load())
    .on('animations.select', (m) => store.patch('animations', { selectedId: m.id }))
    .on('animations.options', (m) => catalog.options(m.id));
  installAnimationEdits(app);
}

const card = (p: PresetSummary): PresetCardView => ({
  id: p.id, name: p.name, category: p.category, scope: p.scope, description: p.description ?? null,
});

const EMPTY = { catalog: [], selectedId: null, loading: false, status: null, previewing: null, options: null } as const;

/**
 * Fills the slice from presets.list, but only while an editable talk is open; a reply that a
 * later load or clear superseded is dropped.
 */
function catalogLoader(app: App): { open(editable: boolean): void; load(): Promise<void>; options(id: string | null): Promise<void> } {
  const { store } = app;
  let generation = 0;
  let editable = false;
  const clear = (): void => { generation++; store.patch('animations', EMPTY); };
  const load = async (): Promise<void> => {
    if (!editable) return;
    const gen = ++generation;
    const client = app.sidecar.current?.client;
    if (!client) { store.patch('animations', { ...EMPTY, status: 'The sidecar is not running.' }); return; }
    store.patch('animations', { loading: true, status: null });
    try {
      const { presets } = await presetService(client).listPresets();
      if (gen === generation) store.patch('animations', { catalog: presets.map(card), loading: false });
    } catch (e) {
      if (gen === generation) store.patch('animations', { loading: false, status: describeEditError(e) });
    }
  };
  let request = 0;
  /** The preset document for Effect Options, from the catalog's scope; a superseded reply is dropped. */
  const options = async (id: string | null): Promise<void> => {
    const req = ++request;
    const card = store.state.animations.catalog.find((p) => p.id === id);
    const client = app.sidecar.current?.client;
    if (!card || !client) { store.patch('animations', { options: null }); return; }
    try {
      const { doc } = await presetService(client).getPreset({ id: card.id, scope: card.scope });
      if (req === request) store.patch('animations', { options: doc });
    } catch (e) {
      if (req === request) store.patch('animations', { options: null, status: describeEditError(e) });
    }
  };
  return {
    open(isEditable) { editable = isEditable; if (isEditable) void load(); else clear(); },
    load,
    options,
  };
}
