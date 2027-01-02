// Security review (docs/security.md, "Canvas page messages"): the canvas page runs talk JS, so any
// message it posts may be forged. Each case posts through the real entry point
// (EditingController.canvasMessage, wired by installBuild) over a fake bridge and sidecar, and
// checks that main acts only on the selected id and re-checks a drop's size, type and point.
import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { MAX_DROP_BYTES } from '@sage/app-core/inspector-canvas';
import type { App } from '../src/main/app.ts';
import { installBuild } from '../src/main/build/install.ts';
import { DROP_REFUSED_STATUS } from '../src/main/build/images.ts';
import type { CanvasBridge } from '../src/main/canvas/canvas-bridge.ts';
import { EditingController, type EditingOptions } from '../src/main/canvas/editing-controller.ts';
import { Store } from '../src/main/state/store.ts';
import { initialState, type AppState } from '../src/shared/state.ts';

const popped = vi.hoisted(() => ({ menus: [] as MenuItemConstructorOptions[][] }));
vi.mock('electron', () => ({
  Menu: { buildFromTemplate: (t: MenuItemConstructorOptions[]) => { popped.menus.push(t); return { popup() {} }; } },
  dialog: {}, clipboard: {},
}));

const SELECTED = { id: 'c5-eye', tag: 'svg', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: true };
const HOLD = { index: 7, at: 41, label: 'd4c', backup: false, chapter: 'tools', beat: 'tools.d4c' };
const DROP = { kind: 'canvas', type: 'drop', name: 'pic.png', mime: 'image/png', data: 'QUFB', x: 960, y: 540 };
const MAX_DROP_BASE64 = Math.ceil(MAX_DROP_BYTES / 3) * 4;
const READ_ONLY_METHODS = new Set(['talk.element']);
const settle = () => new Promise((r) => setTimeout(r, 0));

/** The real editing controller and build feature, over a fake bridge, sidecar and edit service. */
function harness() {
  popped.menus = [];
  const store = new Store<AppState>(initialState);
  const rpc: string[] = [];
  const edits: EditOp[] = [];
  const bridge = { activeRoot: async () => 'c5', stack: async () => null, enable: async () => null } as unknown as CanvasBridge;
  const canvas = { overlay: bridge, reload: () => {} };
  const editing = new EditingController({ store, sidecar: { current: undefined }, canvas, script: () => 'canvas.js', nativeUndo: () => {} } as unknown as EditingOptions);
  editing.edits.service = {
    edit: async (op) => { edits.push(op); return { ok: true, diagnostics: [], changed: [], inverse: { patches: [], digests: {} } }; },
    revert: async () => { throw new Error('unused'); },
  };
  // Only mutating calls are recorded: the selection watcher's read-only talk.element lookup is not an action the page caused.
  const client = {
    call: async (method: string) => {
      if (!READ_ONLY_METHODS.has(method)) rpc.push(method);
      throw new Error('the fake sidecar answers nothing');
    },
  };
  const commands = { on() { return commands; } };
  const app = { store, editing, canvas, window: {}, sidecar: { current: { client } }, commands, opts: {}, dispatch: async () => {} } as unknown as App;
  installBuild(app);
  store.update((s) => ({
    ...s,
    document: { ...s.document, holds: [HOLD] },
    playback: { ...s.playback, selectedHold: 7 },
    editing: { ...s.editing, canEdit: true, selection: SELECTED },
  }));
  const post = async (m: Record<string, unknown>) => { editing.canvasMessage(m); await settle(); };
  return { store, rpc, edits, post };
}

describe('canvas page messages (security review)', () => {
  it('acts on delete, arrow, menu and drop for the selection (the control case)', async () => {
    const { rpc, edits, post } = harness();
    await post({ kind: 'canvas', type: 'delete', id: 'c5-eye' });
    await post({ kind: 'canvas', type: 'arrow', id: 'c5-eye', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } });
    await post({ kind: 'canvas', type: 'menu', id: 'c5-eye', x: 1, y: 2 });
    await post(DROP);
    expect(rpc).toEqual(['talk.compose', 'assets.add']);
    expect(edits.map((o) => o.op)).toEqual(['setArrow']);
    expect(popped.menus).toHaveLength(1);
  });

  it.each([
    ['delete', { type: 'delete', id: 'c5-other' }],
    ['arrow', { type: 'arrow', id: 'c5-other', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } }],
    ['menu', { type: 'menu', id: 'c5-other', x: 1, y: 2 }],
    ['menu without an id', { type: 'menu', x: 1, y: 2 }],
  ])('ignores a forged %s message for an unselected id', async (_what, msg) => {
    const { store, rpc, edits, post } = harness();
    await post({ kind: 'canvas', ...msg });
    expect(rpc).toEqual([]);
    expect(edits).toEqual([]);
    expect(popped.menus).toEqual([]);
    expect(store.state.editing.selection?.id).toBe('c5-eye');
  });

  it.each([
    ['an oversize drop (past the wire cap)', { data: 'A'.repeat(MAX_DROP_BASE64 + 4) }],
    ['an oversize drop (one byte past the cap main re-checks)', { data: 'A'.repeat(MAX_DROP_BASE64) }],
    ['a .html drop name', { name: 'page.html' }],
    ['a .html drop name with an image type', { name: 'pic.png.html', mime: 'image/png' }],
    ['a NaN drop point', { x: Number.NaN }],
    ['an infinite drop point', { y: Number.POSITIVE_INFINITY }],
    ['a non-image drop type', { mime: 'text/html' }],
    ['a drop name that is a path', { name: '../../.bashrc.png' }],
  ])('ignores %s', async (_what, change) => {
    const { store, rpc, edits, post } = harness();
    await post({ ...DROP, ...change });
    expect(rpc).toEqual([]);
    expect(edits).toEqual([]);
    expect(store.state.status).toBe(DROP_REFUSED_STATUS);
  });
});
