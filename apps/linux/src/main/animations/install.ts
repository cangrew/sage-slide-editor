// The Animation pane and the preset catalog (Direct Building B6).
// Wires the feature into the app: its command handlers, and the catalog, loaded through
// presetService on talk open and sidecar restart and cleared on talk close or a read-only film.
import { describeEditError } from '@sage/app-core/fonts';
import { presetService, type PresetSummary } from '@sage/app-core/preset-protocol';
import { shell } from 'electron';
import type { App } from '../app.ts';
import type { PresetCardView } from '../../shared/state/animations.ts';
import {
  installAnimationEdits, installAnimationPlayback, installAnimationPreview,
} from './animations-controller.ts';
import { electronPresetDialogs } from './dialogs.ts';
import { installPresetLibrary } from './library-controller.ts';

export function installAnimations(app: App): void {
  const { store } = app;
  const catalog = catalogLoader(app);
  app.talk.addHooks({
    opened: (_talk, film) => catalog.open(!film.readOnly),
    restarted: () => void catalog.load(),
    closed: () => catalog.open(false),
  });
  app.commands
    .on('animations.show', (m) => {
      if (!store.state.document.talk) return; // matches the menu item's enabled state
      app.window?.focus();
      store.patch('animations', { shown: store.state.animations.shown + 1, gallery: m.gallery ?? false });
    })
    .on('animations.reload', () => catalog.load())
    .on('animations.select', (m) => store.patch('animations', { selectedId: m.id }));
  installAnimationEdits(app);
  installAnimationPreview(app);
  installAnimationPlayback(app); // shares the edits' queue (queueFor)
  installPresetLibrary(app, {
    dialogs: electronPresetDialogs(() => app.window), libraryDir: () => app.dirs.presetLibrary,
    trash: (path) => shell.trashItem(path), reload: () => catalog.load(),
  });
}

const card = (p: PresetSummary): PresetCardView => ({
  id: p.id, name: p.name, category: p.category, scope: p.scope, description: p.description ?? null,
  ...(p.made ? { made: p.made } : {}),
});

const EMPTY = { catalog: [], selectedId: null, loading: false, status: null, previewing: null, painter: null } as const;

/**
 * Fills the slice from presets.list, but only while an editable talk is open; a reply that a
 * later load or clear superseded is dropped.
 */
function catalogLoader(app: App): { open(editable: boolean): void; load(): Promise<void> } {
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
  return {
    open(isEditable) { editable = isEditable; if (isEditable) void load(); else clear(); },
    load,
  };
}
