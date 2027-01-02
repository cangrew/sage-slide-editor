// The Animation pane and the preset catalog (Direct Building B6).
// Wires the feature into the app: its command handlers, and the catalog, loaded through
// presetService on talk open and sidecar restart and cleared on talk close or a read-only film.
// It reloads when talk.json changes outside the app, when a Claude turn ends and when the talk
// window gains focus (B9.5).
import type { BrowserWindow } from 'electron';
import { describeEditError } from '@sage/app-core/fonts';
import { presetService, type PresetSummary } from '@sage/app-core/preset-protocol';
import type { ChangedParams } from '@sage/app-core/sidecar-protocol';
import type { App } from '../app.ts';
import type { PresetCardView } from '../../shared/state/animations.ts';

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
    .on('animations.show', () => {
      if (!store.state.document.talk) return; // matches the menu item's enabled state
      app.window?.focus();
      store.patch('animations', { shown: store.state.animations.shown + 1 });
    })
    .on('animations.reload', () => catalog.load())
    .on('animations.select', (m) => store.patch('animations', { selectedId: m.id }));
}

const card = (p: PresetSummary): PresetCardView => ({
  id: p.id, name: p.name, category: p.category, scope: p.scope, description: p.description ?? null, made: p.made ?? null,
});

const talkIds = (presets: readonly PresetSummary[]): string[] => presets.filter((p) => p.scope === 'talk').map((p) => p.id);

const EMPTY = { catalog: [], selectedId: null, loading: false, status: null, previewing: null, newFromClaude: [] } as const;

interface CatalogLoader {
  open(editable: boolean): void;
  load(): Promise<void>;
  changed(change: ChangedParams): void;
}

/**
 * Fills the slice from presets.list, but only while an editable talk is open; a reply that a
 * later load or clear superseded is dropped. After a talk.json change of author claude, the next
 * load flags the talk-scope ids it had not seen before as New from Claude.
 */
function catalogLoader(app: App): CatalogLoader {
  const { store } = app;
  let generation = 0;
  let editable = false;
  let known: ReadonlySet<string> = new Set();
  let claudePending = false;
  const clear = (): void => {
    generation++;
    known = new Set();
    claudePending = false;
    store.patch('animations', EMPTY);
  };
  const apply = (presets: readonly PresetSummary[]): void => {
    const ids = talkIds(presets);
    const fresh = claudePending ? ids.filter((id) => !known.has(id)) : [];
    const flagged = store.state.animations.newFromClaude;
    known = new Set(ids);
    claudePending = false;
    store.patch('animations', {
      catalog: presets.map(card), loading: false,
      newFromClaude: [...flagged, ...fresh.filter((id) => !flagged.includes(id))],
    });
  };
  const load = async (): Promise<void> => {
    if (!editable) return;
    const gen = ++generation;
    const client = app.sidecar.current?.client;
    if (!client) { store.patch('animations', { ...EMPTY, status: 'The sidecar is not running.' }); return; }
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
