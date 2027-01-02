// The build feature: its commands' schemas and the controller's gate.
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { composeAt } from '@sage/sidecar/src/build/compose.ts';
import { REPO_ROOT } from '@sage/sidecar/src/core-port.ts';
import { menuTemplate } from '../src/main/menu.ts';
import { commandSchema } from '../src/shared/commands.ts';
import { isCanvasKey } from '../src/shared/commands/canvas.ts';
import { canBuild, canInsert, initialState, type AppState } from '../src/shared/state.ts';
import { BUILD_TOOLS, BuildToolbar, buildToolTestId } from '../src/renderer/src/canvas/BuildToolbar.tsx';
import type { Command } from '../src/shared/commands.ts';
import { Store } from '../src/main/state/store.ts';
import { BuildController, describeIds, MAX_LISTED_JS_REFS, NO_BEAT_STATUS, PLAYING_STATUS, TEXT_EDITING_STATUS, tooManyStatus } from '../src/main/build/controller.ts';
import { buildFeature, installBuild } from '../src/main/build/install.ts';
import type { App } from '../src/main/app.ts';
import { EditingController, type EditingOptions } from '../src/main/canvas/editing-controller.ts';
import { CanvasController, type CanvasControllerOptions } from '../src/main/canvas/canvas-controller.ts';
import { insertMenu } from '../src/main/build/menu.ts';
import type { MenuHost } from '../src/main/menu-types.ts';
import type { MenuItemConstructorOptions } from 'electron';
import type { CanvasBridge } from '../src/main/canvas/canvas-bridge.ts';
import type { ComposeDeleteResult, ComposeParams, ComposeResult } from '@sage/app-core/build-protocol';
import { ObjectClipboard } from '../src/main/build/clipboard.ts';
import type { EditOp, EditResult } from '@sage/app-core/edit-protocol';
import type { CanvasStackEntry } from '@sage/app-core/inspector-canvas';
import { arrangeMenu } from '../src/main/build/menu.ts';
import { SidecarError } from '@sage/app-core/sidecar-client';
import { ErrorCode } from '@sage/app-core/sidecar-protocol';

// The toolbar's renderer store: a state the tests set, and the commands it sends.
const toolbar = vi.hoisted(() => ({ state: undefined as unknown, sent: [] as unknown[] }));
vi.mock('../src/renderer/src/store.ts', () => ({ useAppState: () => toolbar.state, send: (c: unknown) => { toolbar.sent.push(c); } }));

const DELETE_OP: ComposeDeleteResult['op'] = { op: 'batch', args: { title: 'Delete', ops: [{ op: 'deleteElement', args: { id: 'c5-eye' } }] } };
const SELECTED = { id: 'c5-eye', tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: true };

type Compose = ConstructorParameters<typeof BuildController>[0]['compose'];
type ComposeInsert = ConstructorParameters<typeof BuildController>[0]['composeInsert'];

const INSERT_OP: NonNullable<ComposeResult['op']> = { op: 'batch', args: { title: 'Insert Box', ops: [{ op: 'insertElement', args: { kind: 'box', root: 'c5', id: 'c5-box' } }] } };
const D4C = { index: 7, at: 41, label: 'd4c', backup: false, chapter: 'tools', beat: 'tools.d4c' };
const BACKUP = { index: 30, at: 200, label: 'b1', backup: true, chapter: 'backup', beat: 'backup.b1' };

function setup(editable = true, jsRefs: ComposeDeleteResult['jsRefs'] = [], refuse?: string) {
  const store = new Store<AppState>(initialState);
  const gate = { editable, applyOk: true, root: 'c5' as string | null, onCompose: () => {}, stack: null as CanvasStackEntry[] | null };
  const calls: string[] = [];
  const composed: ComposeParams[] = [];
  const applied: EditOp[] = [];
  // The fake sidecar composes the delete; the fake editing side applies it.
  const compose: Compose = async (p) => {
    calls.push('compose'); composed.push(p);
    if (refuse) throw new Error(refuse);
    return { op: DELETE_OP, jsRefs };
  };
  const composeInsert: ComposeInsert = async (p) => {
    calls.push('compose'); composed.push(p); gate.onCompose();
    if (p.beat.startsWith('backup.')) throw new Error('chapter "backup" has no scene to insert into');
    return { op: INSERT_OP, ids: [`${p.root ?? 'c5'}-${p.kind}`] };
  };
  const pending: [string, boolean][] = [];
  const apply = async (op: EditOp) => { calls.push('apply'); applied.push(op); return gate.applyOk ? { ok: true } as never : undefined; };
  const ctl = new BuildController({
    store, editable: () => gate.editable, compose, composeInsert, apply, clipboard: new ObjectClipboard(),
    composeDuplicate: async () => { throw new Error('no duplicate here'); }, element: async () => { throw new Error('no element here'); },
    activeRoot: async () => gate.root, chooseImage: async () => undefined, addAsset: async () => { throw new Error('no assets here'); }, systemImage: async () => undefined,
    stack: async (id) => { calls.push(`stack ${id}`); return gate.stack; },
    selectAfterReload: (id, text) => { calls.push('select'); pending.push([id, text]); return () => { calls.push('cancel'); }; },
    saveText: async () => { if (store.state.editing.textEditing !== null) { calls.push('saveText'); store.patch('editing', { textEditing: null }); } },
  });
  return { store, gate, ctl, calls, composed, applied, pending };
}

describe('build commands', () => {
  it.each([
    { type: 'build.insert', kind: 'text' },
    { type: 'build.insert', kind: 'arrow' },
    { type: 'build.delete' },
    { type: 'build.duplicate' },
    { type: 'build.arrange', to: 'front' },
    { type: 'build.arrange', to: 'backward' },
    { type: 'build.insertImage' },
    { type: 'build.replaceImage' },
    { type: 'edit.cut' },
    { type: 'edit.copy' },
    { type: 'edit.paste' },
  ])('accepts $type', (cmd) => {
    // Act
    const parsed = commandSchema.safeParse(cmd);
    // Assert
    expect(parsed.success).toBe(true);
  });

  it.each([
    { type: 'build.insert' },
    { type: 'build.insert', kind: 'image' },
    { type: 'build.insert', kind: 'script' },
    { type: 'build.arrange', to: 'sideways' },
    { type: 'build.arrange', to: { index: 2 } },
  ])('rejects %j', (cmd) => {
    // Act
    const parsed = commandSchema.safeParse(cmd);
    // Assert
    expect(parsed.success).toBe(false);
  });
});

describe('BuildController', () => {
  it('refuses while the film is playing and says why', () => {
    // Arrange: the talk is editable, so only playback blocks.
    const { store, ctl } = setup(true);
    store.patch('playback', { playing: true });
    // Act
    const ready = ctl.ready();
    // Assert
    expect(ready).toBe(false);
    expect(store.state.status).toBe('Pause the film to insert or change objects.');
  });

  it('refuses when the talk cannot be edited', () => {
    // Arrange
    const { store, ctl } = setup(false);
    // Act
    const ready = ctl.ready();
    // Assert
    expect(ready).toBe(false);
    expect(store.state.status).toBe('Objects can be changed only on a paused, editable talk.');
  });

  it('is ready on a paused editable talk and leaves the status alone', () => {
    // Arrange
    const { store, ctl } = setup(true);
    // Act
    const ready = ctl.ready();
    // Assert
    expect(ready).toBe(true);
    expect(store.state.status).toBeNull();
  });

  it('refuses every action while playing', async () => {
    // Arrange: the talk is editable, so only playback blocks.
    const { store, ctl } = setup(true);
    store.patch('playback', { playing: true });
    const actions = [
      () => ctl.insert('box'), () => ctl.delete(), () => ctl.duplicate(),
      () => ctl.arrange('front'), () => ctl.insertImage(), () => ctl.replaceImage(),
      () => ctl.cut(), () => ctl.copy(), () => ctl.paste(),
    ];
    for (const action of actions) {
      store.set('status', null);
      // Act
      const result = await action();
      // Assert
      expect(result).toBe(false);
      expect(store.state.status).toBe(PLAYING_STATUS);
    }
  });
});

describe('BuildController.delete', () => {
  it('composes the delete of the selection, then applies its op', async () => {
    // Arrange
    const { store, ctl, calls, composed, applied } = setup(true);
    store.patch('editing', { selection: SELECTED });
    // Act
    const done = await ctl.delete();
    // Assert
    expect(done).toBe(true);
    expect(calls).toEqual(['compose', 'apply']);
    expect(composed).toEqual([{ intent: 'delete', ids: ['c5-eye'] }]);
    expect(applied).toEqual([DELETE_OP]);
    expect(store.state.status).toBeNull();
  });

  it('deletes every selected object with one compose delete', async () => {
    // Arrange
    const { store, ctl, calls, composed } = setup(true);
    const item = (id: string) => ({ id, tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: false });
    store.patch('editing', { selection: SELECTED, multi: [item('c5-eye'), item('c5-box')] });
    // Act
    const done = await ctl.delete();
    // Assert
    expect(done).toBe(true);
    expect(calls).toEqual(['compose', 'apply']);
    expect(composed).toEqual([{ intent: 'delete', ids: ['c5-eye', 'c5-box'] }]);
  });

  it('refuses to delete more objects than one batch holds, composing nothing', async () => {
    // Arrange
    const { store, ctl, calls } = setup(true);
    // Act
    const done = await ctl.delete(Array.from({ length: 201 }, (_, i) => `o${i}`));
    // Assert
    expect(done).toBe(false);
    expect(calls).toEqual([]);
    expect(store.state.status).toBe(tooManyStatus('delete'));
  });

  it('names a few ids and counts the rest', () => {
    expect(describeIds(['a'])).toBe('#a');
    expect(describeIds(['a', 'b', 'c', 'd', 'e'])).toBe('#a, #b, #c, and 2 more');
  });

  it('lists the JS references the delete leaves in the status line', async () => {
    // Arrange
    const refs = [
      { beat: 'tools.rr', file: 'beats/tools.js', range: [596, 637] as [number, number], method: 'in', sel: '#c5-eye' },
      { beat: 'results.rq1', file: 'beats/results.js', range: [261, 359] as [number, number], method: 'out', sel: null },
    ];
    const { store, ctl } = setup(true, refs);
    // Act
    await ctl.delete(['c5-eye']);
    // Assert
    expect(store.state.status).toBe('Deleted #c5-eye; JS still refers to it: tools.rr beats/tools.js in(#c5-eye), results.rq1 beats/results.js out');
  });

  it('refuses while text is being edited and composes nothing', async () => {
    // Arrange
    const { store, ctl, calls } = setup(true);
    store.patch('editing', { selection: SELECTED, textEditing: 'c5-eye' });
    // Act
    const done = await ctl.delete();
    // Assert
    expect(done).toBe(false);
    expect(calls).toEqual([]);
    expect(store.state.status).toBe(TEXT_EDITING_STATUS);
  });

  it('names only the first JS references and counts the rest', async () => {
    // Arrange
    const ref = { beat: 'b', file: 'beats/b.js', range: [0, 1] as [number, number], method: 'in', sel: null };
    const { store, ctl } = setup(true, Array.from({ length: MAX_LISTED_JS_REFS + 2 }, () => ref));
    // Act
    await ctl.delete(['c5-eye']);
    // Assert
    expect(store.state.status).toBe('Deleted #c5-eye; JS still refers to it: b beats/b.js in, b beats/b.js in, b beats/b.js in, and 2 more');
  });

  it('reports a refused compose as an error and applies nothing', async () => {
    // Arrange
    const { store, ctl, applied } = setup(true, [], '#stage is a scene root');
    // Act
    const done = await ctl.delete(['stage']);
    // Assert
    expect(done).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.error).toBe('Could not delete #stage: #stage is a scene root');
  });
});

describe('BuildController.insert', () => {
  it('composes a box at the selected hold\'s beat in the active root, applies it and selects it after the reload', async () => {
    // Arrange
    const { store, ctl, calls, composed, applied, pending } = setup(true);
    store.update((s) => ({ ...s, document: { ...s.document, holds: [D4C, BACKUP] }, playback: { ...s.playback, selectedHold: 7 } }));
    // Act
    const done = await ctl.insert('box');
    // Assert
    expect(done).toBe(true);
    expect(calls).toEqual(['compose', 'select', 'apply']);
    expect(composed).toEqual([{ intent: 'insert', kind: 'box', beat: 'tools.d4c', root: 'c5' }]);
    expect(applied).toEqual([INSERT_OP]);
    expect(pending).toEqual([['c5-box', false]]);
  });

  it('gives a text box its placeholder text and the caret after the reload', async () => {
    // Arrange
    const { store, ctl, composed, pending } = setup(true);
    store.update((s) => ({ ...s, document: { ...s.document, holds: [D4C] }, playback: { ...s.playback, selectedHold: 7 } }));
    // Act
    await ctl.insert('text');
    // Assert
    expect(composed).toEqual([{ intent: 'insert', kind: 'text', beat: 'tools.d4c', root: 'c5', text: 'Text' }]);
    expect(pending).toEqual([['c5-text', true]]);
  });

  it('saves open text editing before it leaves the new object\'s pending selection', async () => {
    // Arrange
    const { store, ctl, calls, pending } = setup(true);
    store.update((s) => ({ ...s, document: { ...s.document, holds: [D4C] }, playback: { ...s.playback, selectedHold: 7 } }));
    store.patch('editing', { selection: SELECTED, textEditing: 'c5-eye' });
    // Act
    const done = await ctl.insert('text');
    // Assert
    expect(done).toBe(true);
    expect(calls).toEqual(['saveText', 'compose', 'select', 'apply']);
    expect(pending).toEqual([['c5-text', true]]);
  });

  it('is refused in the backup chapter (no scene) and applies nothing', async () => {
    // Arrange
    const { store, ctl, applied, pending } = setup(true);
    store.update((s) => ({ ...s, document: { ...s.document, holds: [D4C, BACKUP] }, playback: { ...s.playback, selectedHold: 30 } }));
    // Act
    const done = await ctl.insert('box');
    // Assert
    expect(done).toBe(false);
    expect(applied).toEqual([]);
    expect(pending).toEqual([]);
    expect(store.state.error).toBe('Could not insert a box: chapter "backup" has no scene to insert into');
  });

  it('sends no root when the canvas shows none (the sidecar picks the only one)', async () => {
    // Arrange
    const { store, gate, ctl, composed } = setup(true);
    gate.root = null;
    store.update((s) => ({ ...s, document: { ...s.document, holds: [D4C] }, playback: { ...s.playback, selectedHold: 7 } }));
    // Act
    await ctl.insert('box');
    // Assert
    expect(composed).toEqual([{ intent: 'insert', kind: 'box', beat: 'tools.d4c' }]);
  });

  it('cancels the pending selection when the edit does not land', async () => {
    // Arrange
    const { store, gate, ctl, calls } = setup(true);
    gate.applyOk = false;
    store.update((s) => ({ ...s, document: { ...s.document, holds: [D4C] }, playback: { ...s.playback, selectedHold: 7 } }));
    // Act
    const done = await ctl.insert('box');
    // Assert
    expect(done).toBe(false);
    expect(calls).toEqual(['compose', 'select', 'apply', 'cancel']);
  });

  it('applies nothing when the film starts playing during the compose', async () => {
    // Arrange
    const { store, gate, ctl, calls } = setup(true);
    gate.onCompose = () => store.patch('playback', { playing: true });
    store.update((s) => ({ ...s, document: { ...s.document, holds: [D4C] }, playback: { ...s.playback, selectedHold: 7 } }));
    // Act
    const done = await ctl.insert('box');
    // Assert
    expect(done).toBe(false);
    expect(calls).toEqual(['compose']);
    expect(store.state.status).toBe(PLAYING_STATUS);
  });

  it.each([
    ['arrow', { kind: 'arrow' }, 'c5-arrow'],
    ['line', { kind: 'arrow', head: 'none' }, 'c5-arrow'],
  ] as const)('composes Insert %s as an arrow at the beat and selects it after the reload', async (kind, shape, id) => {
    // Arrange
    const { store, ctl, composed, pending } = setup(true);
    store.update((s) => ({ ...s, document: { ...s.document, holds: [D4C] }, playback: { ...s.playback, selectedHold: 7 } }));
    // Act
    const done = await ctl.insert(kind);
    // Assert
    expect(done).toBe(true);
    expect(composed).toEqual([{ intent: 'insert', ...shape, beat: 'tools.d4c', root: 'c5' }]);
    expect(pending).toEqual([[id, false]]);
  });

  it('asks for a hold when none with a beat is selected', async () => {
    // Arrange
    const { store, ctl, calls } = setup(true);
    // Act
    const done = await ctl.insert('ellipse');
    // Assert
    expect(done).toBe(false);
    expect(calls).toEqual([]);
    expect(store.state.status).toBe(NO_BEAT_STATUS);
  });
});

describe('BuildController.arrange', () => {
  const abs = (id: string | null, z: number | 'auto' = 'auto') => ({ id, z, position: 'absolute' });
  const arranging = (stack: CanvasStackEntry[] | null) => {
    const t = setup(true);
    t.gate.stack = stack;
    t.store.patch('editing', { selection: { ...SELECTED, id: 'bugchip' } });
    return t;
  };

  it('applies a DOM-only plan as one reorderElement and reselects the element', async () => {
    // Arrange: no sibling has a z-index, so the source order alone decides painting.
    const { ctl, calls, applied, pending } = arranging([abs('bugchip'), abs(null), abs('c2')]);
    // Act
    const done = await ctl.arrange('front');
    // Assert
    expect(done).toBe(true);
    expect(calls).toEqual(['stack bugchip', 'select', 'apply']);
    expect(applied).toEqual([{ op: 'reorderElement', args: { id: 'bugchip', to: 'front' } }]);
    expect(pending).toEqual([['bugchip', false]]);
  });

  it('applies a z-index plan (a sibling carries a z-index) as one Arrange batch', async () => {
    // Arrange: #bugchip paints above #c2 by its z-index of 1; sending it back joins #c2's layer.
    const { ctl, applied } = arranging([abs('c2'), abs('bugchip', 1)]);
    // Act
    const done = await ctl.arrange('back');
    // Assert
    expect(done).toBe(true);
    expect(applied).toEqual([{ op: 'batch', args: { title: 'Arrange', ops: [
      { op: 'setStyle', args: { id: 'bugchip', style: { zIndex: 0 } } },
      { op: 'reorderElement', args: { id: 'bugchip', to: { index: 0 } } },
    ] } }]);
  });

  it('refuses a move that changes nothing, says why and applies nothing', async () => {
    // Arrange
    const { store, ctl, calls, applied } = arranging([abs('c2'), abs('bugchip')]);
    // Act
    const done = await ctl.arrange('forward');
    // Assert
    expect(done).toBe(false);
    expect(calls).toEqual(['stack bugchip']);
    expect(applied).toEqual([]);
    expect(store.state.status).toBe('Could not arrange #bugchip: #bugchip is already there');
  });

  it('applies a move of an address selection without reselecting the stale address', async () => {
    // Arrange: after the move the address names another element, so nothing is reselected.
    const addr = 'c5>div:nth-child(2)';
    const { store, ctl, calls, applied, pending } = arranging([abs('c2'), abs(addr)]);
    store.patch('editing', { selection: { ...SELECTED, id: addr } });
    // Act
    const done = await ctl.arrange('back');
    // Assert
    expect(done).toBe(true);
    expect(calls).not.toContain('select');
    expect(pending).toEqual([]);
    expect(applied).toEqual([{ op: 'reorderElement', args: { id: addr, to: 'back' } }]);
  });

  it('refuses while text is being edited, as the menu does', async () => {
    // Arrange
    const { store, ctl, calls, applied } = arranging([abs('bugchip'), abs('c2')]);
    store.patch('editing', { textEditing: 'c4-h' });
    // Act
    const done = await ctl.arrange('front');
    // Assert
    expect(done).toBe(false);
    expect(calls).toEqual([]);
    expect(applied).toEqual([]);
    expect(store.state.status).toBe(TEXT_EDITING_STATUS);
  });

  it('refuses when the canvas cannot report the siblings', async () => {
    // Arrange
    const { store, ctl, applied } = arranging(null);
    // Act
    const done = await ctl.arrange('front');
    // Assert
    expect(done).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.status).toBe('Could not arrange #bugchip: the canvas did not report its siblings');
  });
});

describe('the Arrange submenu', () => {
  const host = { store: { state: initialState, subscribe: () => () => {} }, dispatch: async () => {} } as MenuHost;
  const at = (selected: boolean): AppState => ({
    ...initialState,
    editing: { ...initialState.editing, canEdit: true, selection: selected ? SELECTED : null },
  });

  it('binds Ctrl+] and Ctrl+[ with Shift for front and back, enabled for a selection', () => {
    // Act
    const items = arrangeMenu(host, at(true));
    // Assert
    expect(items.map((i) => [i.label, i.accelerator, i.enabled])).toEqual([
      ['Bring to Front', 'CmdOrCtrl+Shift+]', true], ['Bring Forward', 'CmdOrCtrl+]', true],
      ['Send Backward', 'CmdOrCtrl+[', true], ['Send to Back', 'CmdOrCtrl+Shift+[', true],
    ]);
    expect(arrangeMenu(host, at(false)).every((i) => !i.enabled)).toBe(true);
  });

  it('is a Format menu submenu', () => {
    // Act
    const format = menuTemplate(host, at(true)).find((m) => m.label === 'F&ormat');
    // Assert
    const items = format?.submenu as MenuItemConstructorOptions[];
    const arrange = items.findIndex((i) => i.label === 'Arrange');
    expect(arrange).toBeGreaterThan(0);
    expect(items[arrange - 1]?.type).toBe('separator');
  });
});

describe('the Insert menu', () => {
  const host = { store: { state: initialState, subscribe: () => () => {} }, dispatch: async () => {} } as MenuHost;
  const at = (p: { canEdit?: boolean; playing?: boolean; hold?: number | null; presenting?: boolean }): AppState => ({
    ...initialState,
    document: { ...initialState.document, holds: [D4C] },
    editing: { ...initialState.editing, canEdit: p.canEdit ?? true },
    playback: { ...initialState.playback, playing: p.playing ?? false, selectedHold: p.hold === undefined ? 7 : p.hold },
    present: { ...initialState.present, running: p.presenting ?? false },
  });

  const shapes = (items: MenuItemConstructorOptions[]) => items.filter((i) => i.type !== 'separator' && i.label !== 'Image…');

  it('lists Text, Box, Ellipse, Arrow, Line and Image...', async () => {
    // Arrange
    const sent: Command[] = [];
    const h = { ...host, dispatch: async (c: Command) => { sent.push(c); } } as MenuHost;
    // Act
    const items = insertMenu(h, at({})).insert ?? [];
    for (const i of items.filter((x) => x.label === 'Arrow' || x.label === 'Line')) (i.click as () => void)();
    await new Promise((r) => setTimeout(r, 0));
    // Assert
    expect(items.filter((i) => i.type !== 'separator').map((i) => i.label)).toEqual(['Text', 'Box', 'Ellipse', 'Arrow', 'Line', 'Image…']);
    expect(sent).toEqual<Command[]>([{ type: 'build.insert', kind: 'arrow' }, { type: 'build.insert', kind: 'line' }]);
    expect(shapes(items).every((i) => i.enabled)).toBe(true);
    expect(items.find((i) => i.label === 'Image…')?.enabled).toBe(true);
  });

  it('is the application menu\'s Insert, right after Edit', () => {
    // Act
    const labels = menuTemplate(host, at({})).map((m) => m.label);
    // Assert
    expect(labels[labels.indexOf('&Edit') + 1]).toBe('&Insert');
  });

  it.each([
    [{}, true],
    [{ canEdit: false }, false],
    [{ playing: true }, false],
    [{ hold: null }, false],
    [{ presenting: true }, false],
  ])('enablement at %j is %s', (p, enabled) => {
    // Act
    const items = insertMenu(host, at(p)).insert ?? [];
    // Assert
    expect(canInsert(at(p))).toBe(enabled);
    expect(shapes(items).every((i) => i.enabled === enabled)).toBe(true);
  });
});

function editing() {
  const store = new Store<AppState>(initialState);
  const opts = {
    store, sidecar: { current: undefined }, canvas: { overlay: undefined, reload: () => {} },
    script: () => 'canvas.js', nativeUndo: () => {},
  } as unknown as EditingOptions;
  const ctl = new EditingController(opts);
  const asked: string[] = [];
  ctl.onDelete((ids) => { asked.push(...ids); });
  return { store, ctl, asked };
}

describe('the canvas drop message', () => {
  it('goes to the drop listener unparsed, with no edit or selection change', () => {
    // Arrange
    const { store, ctl } = editing();
    store.patch('editing', { selection: SELECTED });
    const got: unknown[] = [];
    ctl.onDrop((raw) => { got.push(raw); });
    const raw = { kind: 'canvas', type: 'drop', name: 'x.html', data: '', x: Number.NaN, y: 0 };
    const before = store.state.editing;
    // Act
    ctl.canvasMessage(raw);
    // Assert
    expect(got).toEqual([raw]);
    expect(got[0]).toBe(raw);
    expect(store.state.editing).toBe(before);
  });

  it('is ignored without a listener', () => {
    // Arrange
    const { ctl } = editing();
    // Act and Assert
    expect(() => ctl.canvasMessage({ kind: 'canvas', type: 'drop' })).not.toThrow();
  });
});

describe('the canvas delete message', () => {
  it('is routed when its id is the selection', () => {
    // Arrange
    const { store, ctl, asked } = editing();
    store.patch('editing', { selection: SELECTED });
    // Act
    ctl.canvasMessage({ kind: 'canvas', type: 'delete', id: 'c5-eye' });
    // Assert
    expect(asked).toEqual(['c5-eye']);
  });

  it('is ignored for an id that is not selected (the page runs talk JS)', () => {
    // Arrange
    const { store, ctl, asked } = editing();
    store.patch('editing', { selection: SELECTED });
    // Act
    ctl.canvasMessage({ kind: 'canvas', type: 'delete', id: 'other' });
    ctl.canvasMessage({ kind: 'canvas', type: 'select' });
    ctl.canvasMessage({ kind: 'canvas', type: 'delete', id: 'c5-eye' });
    // Assert
    expect(asked).toEqual([]);
  });

  it('asks for the whole set when the primary is deleted', () => {
    // Arrange
    const { store, ctl, asked } = editing();
    const item = (id: string) => ({ id, tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: false });
    store.patch('editing', { selection: SELECTED, multi: [item('c5-box'), item('c5-eye')] });
    // Act
    ctl.canvasMessage({ kind: 'canvas', type: 'delete', id: 'c5-eye' });
    // Assert
    expect(asked).toEqual(['c5-box', 'c5-eye']);
  });

  it('is believed after a select of the same id (talk JS can post both; it is one undo step)', () => {
    // Arrange
    const { ctl, asked } = editing();
    // Act
    ctl.canvasMessage({ kind: 'canvas', type: 'select', ...SELECTED });
    ctl.canvasMessage({ kind: 'canvas', type: 'delete', id: 'c5-eye' });
    // Assert
    expect(asked).toEqual(['c5-eye']);
  });
});

describe('the canvas arrow message', () => {
  const ARR = { ...SELECTED, id: 'arr', tag: 'svg' };
  const MSG = { kind: 'canvas', type: 'arrow', id: 'arr', from: { x: 200, y: 300 }, to: { x: 720, y: 380 } };
  const settle = () => new Promise((r) => setTimeout(r, 0));
  function arrowEditing(refuse?: string, edit?: () => Promise<EditResult>) {
    const e = editing();
    const sent: EditOp[] = [];
    e.ctl.edits.service = {
      edit: async (op) => {
        sent.push(op);
        if (edit) return edit();
        if (refuse) throw new SidecarError({ kind: 'remote', error: { code: ErrorCode.editFailed, message: refuse, data: { code: 'arrow-edited' } } });
        return { ok: true, diagnostics: [], changed: ['s.html'], inverse: { patches: [{ file: 's.html', range: [0, 1], newText: 'a' }], digests: {} } }; },
      revert: async () => { throw new Error('unused'); },
    };
    e.store.patch('editing', { canEdit: true, selection: ARR });
    const calls: unknown[] = [];
    const bridge = { enable: async (_s: string, id: string | null) => { calls.push(['enable', id]); return { object: id ? { ...ARR, id } : null, scope: null }; } } as unknown as CanvasBridge;
    return { ...e, sent, calls, bridge };
  }

  it('gives one setArrow edit for the selected arrow, then reselects it after the reload', async () => {
    // Arrange
    const { store, ctl, sent, calls, bridge } = arrowEditing();
    // Act
    ctl.canvasMessage(MSG);
    await settle();
    store.patch('editing', { selection: null }); // the reload's own messages may clear it
    ctl.booted(bridge);
    await settle();
    // Assert
    expect(sent).toEqual<EditOp[]>([{ op: 'setArrow', args: { id: 'arr', from: { x: 200, y: 300 }, to: { x: 720, y: 380 } } }]);
    expect(ctl.edits.undoStack.map((u) => u.title)).toEqual(['Edit Arrow']);
    expect(calls).toEqual([['enable', 'arr']]);
    expect(store.state.editing.selection?.id).toBe('arr');
  });

  it('is ignored for an id that is not selected', async () => {
    // Arrange
    const { ctl, sent } = arrowEditing();
    // Act
    ctl.canvasMessage({ ...MSG, id: 'other' });
    await settle();
    // Assert
    expect(sent).toEqual([]);
  });

  it('shows a refused setArrow\'s reason in the status line', async () => {
    // Arrange
    const { store, ctl, sent } = arrowEditing('#arr was edited by hand; edit its markup instead');
    // Act
    ctl.canvasMessage(MSG);
    await settle();
    // Assert
    expect(sent).toHaveLength(1);
    expect(store.state.status).toBe('Cannot edit: #arr was edited by hand; edit its markup instead');
    expect(store.state.error).toBeNull();
    expect(ctl.edits.undoStack).toEqual([]);
  });

  it('keeps no pending selection after a setArrow that changed nothing (no reload follows)', async () => {
    // Arrange
    const unchanged = async (): Promise<EditResult> => ({ ok: true, diagnostics: [], changed: [], inverse: { patches: [], digests: {} } });
    const { store, ctl, calls, bridge } = arrowEditing(undefined, unchanged);
    // Act
    ctl.canvasMessage(MSG);
    await settle();
    store.patch('editing', { selection: { ...SELECTED, id: 'b' } }); // then box #b is clicked
    ctl.booted(bridge); // a later edit's reload
    await settle();
    // Assert
    expect(ctl.edits.undoStack).toEqual([]);
    expect(calls).toEqual([['enable', 'b']]);
  });

  it('puts a setArrow failure that is not a refusal in the error field', async () => {
    // Arrange
    const died = async (): Promise<EditResult> => { throw new Error('the sidecar exited'); };
    const { store, ctl } = arrowEditing(undefined, died);
    // Act
    ctl.canvasMessage(MSG);
    await settle();
    // Assert
    expect(store.state.error).toBe('the sidecar exited');
    expect(store.state.status).not.toBe('the sidecar exited');
  });
});

describe('the pending selection', () => {
  it('selects the inserted object on the next boot and puts the caret in a text box', async () => {
    // Arrange
    const { store, ctl } = editing();
    store.patch('editing', { canEdit: true });
    const calls: unknown[] = [];
    const bridge = {
      enable: async (_src: string, id: string | null) => { calls.push(['enable', id]); return { object: { ...SELECTED, id: id ?? '' }, scope: null }; },
      beginText: async (id: string) => { calls.push(['beginText', id]); return true; },
    } as unknown as CanvasBridge;
    // Act
    ctl.selectAfterReload('c5-text', true);
    ctl.booted(bridge);
    await new Promise((r) => setTimeout(r, 0));
    ctl.booted(bridge);
    await new Promise((r) => setTimeout(r, 0));
    // Assert: the second boot restores the selection without the caret.
    expect(calls).toEqual([['enable', 'c5-text'], ['beginText', 'c5-text'], ['enable', 'c5-text']]);
    expect(store.state.editing.selection?.id).toBe('c5-text');
  });
});

describe('the pending selection after a failed insert', () => {
  const bridgeLog = (calls: unknown[]) => ({
    enable: async (_src: string, id: string | null) => { calls.push(['enable', id]); return id ? { object: { ...SELECTED, id }, scope: null } : null; },
    beginText: async (id: string) => { calls.push(['beginText', id]); return true; },
  } as unknown as CanvasBridge);
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('is cancelled, so the reload restores the previous selection', async () => {
    // Arrange
    const { store, ctl } = editing();
    store.patch('editing', { canEdit: true, selection: SELECTED });
    const calls: unknown[] = [];
    // Act
    ctl.selectAfterReload('c5-box', false)();
    ctl.booted(bridgeLog(calls));
    await settle();
    // Assert
    expect(calls).toEqual([['enable', 'c5-eye']]);
    expect(store.state.editing.selection?.id).toBe('c5-eye');
  });

  it('is used up by a boot that cannot select, so a later reload does not pick it', async () => {
    // Arrange
    const { store, ctl } = editing();
    const calls: unknown[] = [];
    ctl.selectAfterReload('c5-box', false);
    ctl.booted(bridgeLog(calls));
    await settle();
    store.patch('editing', { canEdit: true, selection: SELECTED });
    // Act
    ctl.booted(bridgeLog(calls));
    await settle();
    // Assert
    expect(calls).toEqual([['enable', 'c5-eye']]);
  });
});

describe('insert through the real talk.compose on an issta26 copy', () => {
  function install() {
    const base = mkdtempSync(join(tmpdir(), 'sage-insert-'));
    const root = join(base, 'issta26');
    cpSync(join(REPO_ROOT, 'fixtures/issta26'), root, { recursive: true });
    const { store, ctl: editingCtl } = editing();
    const applied: EditOp[] = [];
    const client = { call: async (_m: string, _schema: unknown, params: never) => composeAt(root, params) };
    Object.defineProperty(editingCtl, 'editable', { get: () => true });
    editingCtl.apply = async (op) => { applied.push(op); return { ok: true } as never; };
    const commands = { on() { return commands; } };
    const canvas = { overlay: { activeRoot: async () => 'c5' } };
    const app = { opts: {}, store, editing: editingCtl, canvas, sidecar: { current: { client } }, commands } as unknown as App;
    installBuild(app);
    store.update((s) => ({ ...s, document: { ...s.document, holds: [D4C, BACKUP] } }));
    return { store, ctl: buildFeature(app), applied, cleanup: () => rmSync(base, { recursive: true, force: true }) };
  }

  it('at tools.d4c inserts into #c5, enters at d4c and leaves at the next chapter', async () => {
    // Arrange
    const { store, ctl, applied, cleanup } = install();
    store.patch('playback', { selectedHold: 7 });
    // Act
    const done = await ctl.insert('box');
    cleanup();
    // Assert
    expect(done).toBe(true);
    const ops = (applied[0] as Extract<EditOp, { op: 'batch' }>).args.ops;
    const id = (ops[0]?.args as { id: string }).id;
    expect(ops.map((o) => [o.op, (o.args as { root?: string; ref?: string }).root ?? (o.args as { ref?: string }).ref])).toEqual([
      ['insertElement', 'c5'], ['setBuilds', 'tools.d4c'], ['setBuilds', 'results.rq1'],
    ]);
    expect(ops[1]?.args).toMatchObject({ builds: expect.arrayContaining([expect.objectContaining({ sel: `#${id}`, preset: 'fade' })]) });
    expect(ops[2]?.args).toMatchObject({ builds: expect.arrayContaining([expect.objectContaining({ sel: `#${id}`, preset: 'fade-out' })]) });
  });

  it('is refused in the backup chapter (no scene), with the sidecar\'s reason', async () => {
    // Arrange
    const { store, ctl, applied, cleanup } = install();
    store.patch('playback', { selectedHold: 30 });
    // Act
    const done = await ctl.insert('box');
    cleanup();
    // Assert
    expect(done).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.error).toBe('Could not insert a box: chapter "backup" has no scene to insert into');
  });
});

describe('installBuild', () => {
  function install(running: boolean) {
    const { store, ctl: editingCtl } = editing();
    const sent: Array<[string, unknown]> = [];
    const applied: EditOp[] = [];
    const client = { call: async (method: string, _schema: unknown, params: unknown) => { sent.push([method, params]); return { op: DELETE_OP, jsRefs: [] }; } };
    Object.defineProperty(editingCtl, 'editable', { get: () => true });
    editingCtl.apply = async (op) => { applied.push(op); return { ok: true } as never; };
    const commands = { on() { return commands; } };
    const app = { store, editing: editingCtl, sidecar: { current: running ? { client } : undefined }, commands, opts: {} } as unknown as App;
    installBuild(app);
    store.patch('editing', { selection: SELECTED });
    return { store, editingCtl, sent, applied };
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('routes the overlay delete through the sidecar compose, then applies it', async () => {
    // Arrange
    const { editingCtl, sent, applied } = install(true);
    // Act
    editingCtl.canvasMessage({ kind: 'canvas', type: 'delete', id: 'c5-eye' });
    await settle();
    // Assert
    expect(sent.filter(([m]) => m === 'talk.compose')).toEqual([
      ['talk.compose', { intent: 'delete', ids: ['c5-eye'] }],
    ]);
    expect(applied).toEqual([DELETE_OP]);
  });

  it('shows an error when no sidecar runs', async () => {
    // Arrange
    const { store, editingCtl, applied } = install(false);
    // Act
    editingCtl.canvasMessage({ kind: 'canvas', type: 'delete', id: 'c5-eye' });
    await settle();
    // Assert
    expect(applied).toEqual([]);
    expect(store.state.error).toBe('Could not delete #c5-eye: the sidecar is not running');
  });
});

describe('canvas keys', () => {
  it.each(['Delete', 'Backspace', 'Escape'])('accepts canvas.key %s', (name) => {
    // Act
    const parsed = commandSchema.safeParse({ type: 'canvas.key', name });
    // Assert
    expect(parsed.success).toBe(true);
    expect(isCanvasKey(name)).toBe(true);
    expect(isCanvasKey(name.toLowerCase())).toBe(false);
  });

  it('forwards Escape to the overlay and never moves the film for it', async () => {
    // Arrange: an editable, paused canvas whose overlay declines the key.
    const store = new Store<AppState>(initialState);
    store.patch('editing', { canEdit: true });
    const canvas = new CanvasController({ store } as unknown as CanvasControllerOptions);
    const offered: string[] = [];
    const moved: string[] = [];
    Object.assign(canvas, { bridge: { key: async (name: string) => { offered.push(name); return false; } } });
    canvas.next = () => { moved.push('next'); };
    canvas.prev = () => { moved.push('prev'); };
    canvas.through = () => { moved.push('through'); };
    // Act
    await canvas.key('Escape');
    await canvas.key('Delete');
    // Assert
    expect(offered).toEqual(['Escape', 'Delete']);
    expect(moved).toEqual([]);
  });
});

/** The state with the three parts of the build flag set. */
function buildState(canEdit: boolean, playing: boolean, presenting: boolean, hold: number | null = 7): AppState {
  return {
    ...initialState,
    document: { ...initialState.document, holds: [D4C] },
    editing: { ...initialState.editing, canEdit },
    playback: { ...initialState.playback, playing, selectedHold: hold },
    present: { ...initialState.present, running: presenting },
  };
}

describe('canBuild', () => {
  it.each([
    [true, false, false, true],
    [false, false, false, false],
    [true, true, false, false],
    [true, false, true, false],
  ])('canEdit %s, playing %s, presenting %s gives %s', (canEdit, playing, presenting, expected) => {
    // Act, Assert
    expect(canBuild(buildState(canEdit, playing, presenting))).toBe(expected);
  });

  it('is wider than canInsert only by the selected beat', () => {
    // Arrange
    const noBeat = buildState(true, false, false, null);
    // Act, Assert
    expect(canBuild(noBeat)).toBe(true);
    expect(canInsert(noBeat)).toBe(false);
    expect(canInsert(buildState(true, false, false))).toBe(true);
  });
});

/** The buttons in a rendered toolbar, by test id (the toolbar function is called with the store mocked). */
function toolbarButtons(tree: ReactNode): Map<string, ReactElement<{ disabled?: boolean; 'aria-pressed'?: boolean; onClick?: () => void }>> {
  const found = new Map<string, ReactElement<{ disabled?: boolean; 'aria-pressed'?: boolean; onClick?: () => void }>>();
  const walk = (n: ReactNode): void => {
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (!isValidElement<{ children?: ReactNode; 'data-testid'?: string }>(n)) return;
    const id = n.props['data-testid'];
    if (n.type === 'button' && id) found.set(id, n as never);
    walk(n.props.children);
  };
  walk(tree);
  return found;
}

describe('the BuildToolbar selftest hook', () => {
  it('names each tool by a stable test id and sends its command', () => {
    // Arrange
    toolbar.state = buildState(true, false, false);
    toolbar.sent = [];
    // Act
    const buttons = toolbarButtons(BuildToolbar({}));
    for (const t of BUILD_TOOLS) buttons.get(buildToolTestId(t.id))?.props.onClick?.();
    // Assert
    expect([...buttons].filter(([, b]) => !b.props.disabled).map(([id]) => id)).toEqual(['build.tool.text', 'build.tool.box', 'build.tool.ellipse', 'build.tool.arrow']);
    expect(BUILD_TOOLS.map((t) => buildToolTestId(t.id))).toEqual(['build.tool.text', 'build.tool.box', 'build.tool.ellipse', 'build.tool.arrow', 'build.tool.image']);
    expect([...buttons.keys()]).toEqual(BUILD_TOOLS.map((t) => buildToolTestId(t.id)));
    expect(toolbar.sent).toEqual<Command[]>([
      { type: 'layout.tool', kind: 'text' }, { type: 'layout.tool', kind: 'box' },
      { type: 'layout.tool', kind: 'ellipse' }, { type: 'layout.tool', kind: 'arrow' }, { type: 'layout.tool', kind: 'image' },
    ]);
    for (const c of toolbar.sent) expect(commandSchema.safeParse(c).success).toBe(true);
  });

  it('shows the armed tool pressed, and pressing it again disarms', () => {
    // Arrange
    const s = buildState(true, false, false);
    toolbar.state = { ...s, editing: { ...s.editing, tool: 'box' } };
    toolbar.sent = [];
    // Act
    const buttons = toolbarButtons(BuildToolbar({}));
    buttons.get(buildToolTestId('box'))?.props.onClick?.();
    // Assert
    expect([...buttons].filter(([, b]) => b.props['aria-pressed']).map(([id]) => id)).toEqual(['build.tool.box']);
    expect(toolbar.sent).toEqual<Command[]>([{ type: 'layout.tool', kind: null }]);
  });

  it('keeps the armed tool enabled while inserting is off, so pressing it still disarms', () => {
    // Arrange
    const s = buildState(true, true, false);
    toolbar.state = { ...s, editing: { ...s.editing, tool: 'box' } };
    toolbar.sent = [];
    // Act
    const buttons = toolbarButtons(BuildToolbar({}));
    buttons.get(buildToolTestId('box'))?.props.onClick?.();
    // Assert
    expect([...buttons].filter(([, b]) => !b.props.disabled).map(([id]) => id)).toEqual(['build.tool.box']);
    expect(toolbar.sent).toEqual<Command[]>([{ type: 'layout.tool', kind: null }]);
  });

  it('disables every tool when no hold with a beat is selected, like the Insert menu', () => {
    // Arrange
    toolbar.state = buildState(true, false, false, null);
    // Act
    const buttons = toolbarButtons(BuildToolbar({}));
    // Assert
    expect([...buttons.values()].every((b) => b.props.disabled)).toBe(true);
  });

  it('disables every tool while presenting', () => {
    // Arrange
    toolbar.state = buildState(true, false, true);
    // Act
    const buttons = toolbarButtons(BuildToolbar({}));
    // Assert
    expect([...buttons.values()].every((b) => b.props.disabled)).toBe(true);
  });

  it('disables every tool while the flag is off and shows the extra tools', () => {
    // Arrange
    toolbar.state = buildState(true, true, false);
    // Act
    const html = renderToStaticMarkup(createElement(BuildToolbar, { extraTools: createElement('button', { 'data-testid': 'build.tool.extra' }) }));
    const buttons = toolbarButtons(BuildToolbar({}));
    // Assert
    expect([...buttons.values()].every((b) => b.props.disabled)).toBe(true);
    expect(html).toContain('data-testid="build.toolbar"');
    expect(html).toContain('data-testid="build.tool.extra"');
  });
});
