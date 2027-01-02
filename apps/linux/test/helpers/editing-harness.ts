// A fake editing setup for EditingController tests: a store, a fake canvas bridge that logs its
// calls and answers from `page`, and a fake edit service that logs every op it applies.
import type { EditOp, EditResult } from '@sage/app-core/edit-protocol';
import { canvasObject } from '@sage/app-core/inspector-canvas';
import type { CanvasBridge, CanvasSelection } from '../../src/main/canvas/canvas-bridge.ts';
import { EditingController, type EditingOptions } from '../../src/main/canvas/editing-controller.ts';
import { Store } from '../../src/main/state/store.ts';
import { initialState, type AppState, type SelectionItem } from '../../src/shared/state.ts';

/** A selectable object with the given id (and optional box). */
export const item = (id: string, box: Partial<SelectionItem> = {}): SelectionItem => canvasObject({ id, ...box });

/** What the fake page answers; tests change it between steps. */
export interface FakePage {
  /** The selected objects (the set's members, or the one selection). */
  items: SelectionItem[];
  /** The primary of the selection, or null. */
  primary: string | null;
}

export type BridgeCall = [name: string, ...args: unknown[]];

const selectionOf = (page: FakePage): CanvasSelection => ({
  object: page.items.find((i) => i.id === page.primary) ?? null,
  items: page.items,
});

/**
 * A CanvasBridge that answers from `page` and logs every call in `calls`. It fakes only the
 * methods these tests reach (no selectAll, key, format, activeRoot or stack yet): add the ones a
 * new test needs here. Tests must not call ctl.opened(), which would replace the fake edit service.
 */
export function fakeBridge(page: FakePage, calls: BridgeCall[]): CanvasBridge {
  const find = (id: string | null) => page.items.find((i) => i.id === id) ?? null;
  const fake = {
    enable: async (_src: string, id: string | null) => { calls.push(['enable', id]); return find(id); },
    disable: () => { calls.push(['disable']); },
    select: async (id: string | null, silent = false) => { calls.push(['select', id, silent]); return find(id); },
    selectMany: async (ids: readonly string[], silent = false) => { calls.push(['selectMany', [...ids], silent]); return selectionOf(page); },
    selected: async () => { calls.push(['selected']); return selectionOf(page); },
    items: async () => { calls.push(['items']); return page.items; },
    takeText: async () => undefined,
    adopt: async () => {},
    beginText: async () => true,
    rerouteFor: async () => [], // no connectors (unlogged); editing-reroute.test.ts replaces it
  };
  return fake as unknown as CanvasBridge;
}

const result = (): EditResult => ({ inverse: { patches: [{ file: 'scenes/a.html', range: [0, 1], newText: 'x' }], digests: {} }, changed: [], ok: true, diagnostics: [] });

/** An EditingController on a beat-format talk, with the fake bridge and a fake edit service. */
export function editingHarness(page: FakePage = { items: [], primary: null }) {
  const store = new Store<AppState>(initialState);
  store.patch('editing', { canEdit: true });
  const calls: BridgeCall[] = [];
  const ops: EditOp[] = [];
  const bridge = fakeBridge(page, calls);
  const opts = {
    store, sidecar: { current: undefined }, canvas: { overlay: bridge, reload: () => { calls.push(['reload']); } },
    script: () => 'canvas.js', nativeUndo: () => {},
  } as unknown as EditingOptions;
  const ctl = new EditingController(opts);
  ctl.edits.service = { edit: async (op) => { ops.push(op); return result(); }, revert: async () => result() };
  return { store, ctl, bridge, page, calls, ops };
}

/** Lets the controller's pending promises run. */
export const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
