// The Animation pane and the preset catalog (Direct Building B6).
// Wires the feature into the app: its command handlers, and the catalog, loaded through
// presetService on talk open and sidecar restart and cleared on talk close or a read-only film.
// It reloads when talk.json changes outside the app, when a Claude turn ends and when the talk
// window gains focus (B9.5).
import { shell, type BrowserWindow } from 'electron';
import { describeEditError } from '@sage/app-core/fonts';
import { presetService, type PresetSummary } from '@sage/app-core/preset-protocol';
import type { ChangedParams } from '@sage/app-core/sidecar-protocol';
import type { App } from '../app.ts';
import type { PresetCardView } from '../../shared/state/animations.ts';
import {
  installAnimationEdits, installAnimationPlayback, installAnimationPreview,
} from './animations-controller.ts';
import { electronPresetDialogs } from './dialogs.ts';
import { installPresetLibrary } from './library-controller.ts';

/** The file that holds the talk-scope presets. */
const TALK_FILE = 'talk.json';
/** The sidecar's notification that a Claude turn has ended. */
const TURN_END = 'claude.result';

export function installAnimations(app: App): void {
  const { store } = app;
  const catalog = catalogLoader(app);
  const focused = new WeakSet<BrowserWindow>();
  const reloadOnFocus = (): void => {
    const w = app.window;
    if (!w || focused.has(w)) return;
    focused.add(w);
    w.on('focus', () => void catalog.load());
  };
  app.talk.addHooks({
    opened: (_talk, film) => { reloadOnFocus(); catalog.open(!film.readOnly); },
    restarted: () => void catalog.load(),
    closed: () => catalog.open(false),
    changedExternally: (c) => catalog.changed(c),
    notification: (method) => { if (method === TURN_END) void catalog.load(); },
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
  id: p.id, name: p.name, category: p.category, scope: p.scope, description: p.description ?? null, made: p.made ?? null,
});

const talkPresets = (presets: readonly PresetSummary[]): PresetSummary[] => presets.filter((p) => p.scope === 'talk');

const EMPTY = { catalog: [], selectedId: null, loading: false, status: null, previewing: null, newFromClaude: [] } as const;

interface CatalogLoader {
  open(editable: boolean): void;
  load(): Promise<void>;
  changed(change: ChangedParams): void;
}

/**
 * Fills the slice from presets.list, but only while an editable talk is open; a reply that a
 * later load or clear superseded is dropped. A load flags as New from Claude the talk-scope ids
 * missing from the last successful list when a talk.json change of author claude is pending or the
 * preset is made 'claude' (a focus or turn-end load can read Claude's write first). With no
 * baseline yet (the load at open failed) nothing is flagged. Flags whose preset left are dropped.
 */
function catalogLoader(app: App): CatalogLoader {
  const { store } = app;
  let generation = 0;
  let editable = false;
  let known: ReadonlySet<string> | null = null;
  let claudePending = false;
  const clear = (): void => {
    generation++;
    known = null;
    claudePending = false;
    store.patch('animations', EMPTY);
  };
  const apply = (presets: readonly PresetSummary[]): void => {
    const talk = talkPresets(presets);
    const ids = talk.map((p) => p.id);
    const seen = known;
    const fresh = seen === null ? [] : talk
      .filter((p) => !seen.has(p.id) && (claudePending || p.made === 'claude'))
      .map((p) => p.id);
    const kept = store.state.animations.newFromClaude.filter((id) => ids.includes(id));
    known = new Set(ids);
    claudePending = false;
    store.patch('animations', {
      catalog: presets.map(card), loading: false,
      newFromClaude: [...kept, ...fresh.filter((id) => !kept.includes(id))],
    });
  };
  const load = async (): Promise<void> => {
    if (!editable) return;
    const gen = ++generation;
    const client = app.sidecar.current?.client;
    if (!client) {
      // Keeps the session flags: the ids stay in known, so they would never be flagged again.
      const { newFromClaude } = store.state.animations;
      store.patch('animations', { ...EMPTY, newFromClaude, status: 'The sidecar is not running.' });
      return;
    }
    store.patch('animations', { loading: true, status: null });
    try {
      const { presets } = await presetService(client).listPresets();
      if (gen === generation) apply(presets);
    } catch (e) {
      if (gen === generation) store.patch('animations', { loading: false, status: describeEditError(e) });
    }
  };
  return {
    open(isEditable) { editable = isEditable; if (isEditable) void load(); else clear(); },
    load,
    changed(c) {
      if (!c.paths.includes(TALK_FILE)) return;
      if (c.source === 'claude') claudePending = true;
      void load();
    },
  };
}
