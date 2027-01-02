// Security review (docs/security.md, "Canvas page messages"): the canvas page runs talk JS, so any
// message it posts may be forged. Each case posts through the real entry point
// (EditingController.canvasMessage, wired by installBuild) over a fake bridge and sidecar, and
// checks that main acts only on the selected id and re-checks a drop's size, type and point.
// The nodes (C2.15) and convert (C5.17a, C5.17b) cases run with the diagram feature installed too.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { MAX_DROP_BYTES, NODES_MAX } from '@sage/app-core/inspector-canvas';
import type { App } from '../src/main/app.ts';
import { installBuild } from '../src/main/build/install.ts';
import { installDiagram } from '../src/main/diagram/install.ts';
import { DROP_REFUSED_STATUS } from '../src/main/build/images.ts';
import { CanvasBridge, type ConvertDrop } from '../src/main/canvas/canvas-bridge.ts';
import type { FilmHost } from '../src/main/films/film-host.ts';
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
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
/** The selected free arrow a convert names, and the one id the fake page holds for its target. */
const ARROW = { ...SELECTED, cls: 'x-arrow' };
const PAGE_IDS = new Set(['bugchip']);
const CONVERT = { kind: 'canvas', type: 'convert', id: 'c5-eye', end: 'head', target: 'bugchip', anchor: 'left' };
const NODES = { kind: 'canvas', type: 'nodes', id: 'c5-eye', active: true, count: 3, selected: { index: 1, x: 12, y: 8.5 } };
const uninstalls: (() => void)[] = [];
afterEach(() => { uninstalls.splice(0).forEach((off) => off()); });

/**
 * A page film that runs the real CONVERT_PLAN_JS over a fake SageCanvas: both arrow ends are over
 * #bugchip, and document.getElementById finds only the ids in PAGE_IDS, so an unknown or address
 * target finds nothing and the real bridge refuses it ('neither end is over an object with an id').
 */
const page = {
  call: async (body: string, args: Record<string, unknown>) => {
    const chip = { id: 'bugchip' };
    const C = {
      on: true, el: () => ({ dataset: {} }), isArrow: () => true, arrowEnds: () => ({ from: { x: 890, y: 480 }, to: { x: 950, y: 500 } }),
      objectAt: () => chip, anchorAt: () => 'left', wires: { anchorPoint: () => ({ x: 885, y: 490 }) },
    };
    const document = { getElementById: (id: string) => (PAGE_IDS.has(id) ? chip : null) };
    return new Function('window', 'document', ...Object.keys(args), body)({ SageCanvas: C }, document, ...Object.values(args));
  },
} as unknown as FilmHost;
const realBridge = new CanvasBridge(page);
/** Every answer the real bridge's convertPlan gave in a case. */
const plans: unknown[] = [];
const convertPlan = async (id: string, drop?: ConvertDrop) => { const r = await realBridge.convertPlan(id, drop); plans.push(r); return r; };

/** The real editing controller and build feature, over a fake bridge, sidecar and edit service. */
function harness() {
  popped.menus = [];
  plans.splice(0);
  const store = new Store<AppState>(initialState);
  const rpc: string[] = [];
  const edits: EditOp[] = [];
  const bridge = { activeRoot: async () => 'c5', stack: async () => null, enable: async () => null, convertPlan } as unknown as CanvasBridge;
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
  uninstalls.push(installDiagram(app));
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

  it('takes nodes and convert for the selection (the control case)', async () => {
    const { store, rpc, post } = harness();
    await post(NODES);
    expect(store.state.editing.nodes).toEqual({ id: 'c5-eye', count: 3, selected: NODES.selected });
    store.update((s) => ({ ...s, editing: { ...s.editing, selection: ARROW } }));
    await post(CONVERT);
    expect(rpc).toEqual(['talk.compose']);
  });

  it.each([
    ['too many points', { count: NODES_MAX + 1 }],
    ['a selected vertex index past the cap', { selected: { index: NODES_MAX + 1, x: 0, y: 0 } }],
    ['a selected vertex index past the count', { selected: { index: 3, x: 0, y: 0 } }],
    ['a NaN point', { selected: { index: 1, x: Number.NaN, y: 0 } }],
    ['an infinite point', { selected: { index: 1, x: 0, y: Number.POSITIVE_INFINITY } }],
    ['an unselected id', { id: 'c5-other' }],
  ])('ignores a nodes message with %s', async (_what, change) => {
    const { store, rpc, edits, post } = harness();
    await post({ ...NODES, ...change });
    expect(store.state.editing.nodes).toBeNull();
    expect([rpc, edits]).toEqual([[], []]);
  });

  // The plans the real bridge gave: none when main refuses first, its refusal when the page finds no target.
  const NO_TARGET = ['neither end is over an object with an id'];
  it.each([
    ['an unselected id', { id: 'c5-other' }, []],
    ['an unknown target', { target: 'nope' }, NO_TARGET],
    ['a target that is an address', { target: 'bugchip>div' }, NO_TARGET],
    ['an oversize target', { target: 'x'.repeat(1025) }, []],
    ['an unknown end', { end: 'middle' }, []],
  ])('ignores a convert message for %s', async (_what, change, refusals) => {
    const { store, rpc, edits, post } = harness();
    store.update((s) => ({ ...s, editing: { ...s.editing, selection: ARROW } }));
    await post({ ...CONVERT, ...change });
    expect([rpc, edits]).toEqual([[], []]);
    expect(plans).toEqual(refusals);
    expect(store.state.editing.selection?.id).toBe('c5-eye');
  });
});

describe('release sign-off index (docs/security.md)', () => {
  const doc = fs.readFileSync(path.join(REPO, 'docs/security.md'), 'utf8');
  /** GitHub's heading anchor: lowercase, punctuation dropped, spaces to hyphens. */
  const slug = (heading: string): string => heading.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
  /** Each `## ` section's body by its anchor. */
  const sections = new Map(doc.split(/^## /m).slice(1).map((s) => [slug(s.slice(0, s.indexOf('\n'))), s] as const));
  /** The index table's rows: the area, the anchors it links and the repo-relative test files it names. */
  function indexRows(): { area: string; anchors: string[]; tests: string[] }[] {
    const section = sections.get('release-sign-off-index') ?? '';
    return section.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Area')).map((l) => ({
      area: l.split('|')[1]!.trim(),
      anchors: [...l.split('|')[2]!.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]!),
      tests: [...l.matchAll(/`([^`]+\.test\.ts)`/g)].map((m) => m[1]!),
    }));
  }

  it('indexes every area\'s section', () => {
    const rows = indexRows();
    expect(rows.map((r) => r.area.split(' ')[0])).toEqual(['A11.1', 'A11.1b', 'B11.1', 'C4.12', 'D9.1', 'E', 'F8.1', 'A11.2']);
    const linked = rows.flatMap((r) => r.anchors);
    for (const a of linked) expect(sections.has(a), a).toBe(true);
    expect([...sections.keys()].filter((a) => a !== 'release-sign-off-index' && !linked.includes(a))).toEqual([]);
  });

  it('every test file the sign-off index lists exists, and covers the files its sections cite', () => {
    const rows = indexRows();
    expect(rows.every((r) => r.tests.length > 0)).toBe(true);
    for (const t of rows.flatMap((r) => r.tests)) expect(fs.existsSync(path.join(REPO, t)), t).toBe(true);
    for (const r of rows) {
      const listed = new Set(r.tests.map((t) => path.basename(t)));
      const cited = r.anchors.flatMap((a) => [...(sections.get(a) ?? '').matchAll(/[\w-]+\.test\.ts/g)].map((m) => m[0]));
      expect(cited.filter((c) => !listed.has(c)), r.area).toEqual([]);
    }
  });
});
