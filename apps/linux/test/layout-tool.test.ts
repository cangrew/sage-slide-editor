// Draw-to-place: the layout.tool command, the editing side's tool state and place message, and
// the build side's compose insert at the drawn box.
import { describe, expect, it } from 'vitest';
import type { ComposeParams, ComposeResult } from '@sage/app-core/build-protocol';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { commandSchema } from '../src/shared/commands.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { BuildController, IMAGE_TOOL_STATUS, NEW_TEXT, NO_BEAT_STATUS } from '../src/main/build/controller.ts';
import type { CanvasBridge } from '../src/main/canvas/canvas-bridge.ts';
import { NO_SCENE_STATUS } from '../src/main/canvas/editing-controller.ts';
import { editingHarness, settle } from './helpers/editing-harness.ts';

const canvas = (m: Record<string, unknown>) => ({ kind: 'canvas', ...m });
const BOX = { left: 300, top: 250, width: 300, height: 150 };
const INSERT_OP: NonNullable<ComposeResult['op']> = { op: 'batch', args: { title: 'Insert Box', ops: [{ op: 'insertElement', args: { kind: 'box', root: 's1', id: 's1-box' } }] } };
const HOLD = { index: 7, at: 41, label: 'd4c', backup: false, chapter: 'tools', beat: 'tools.d4c' };

describe('the layout.tool command', () => {
  it.each(['text', 'box', 'ellipse', 'image', null])('accepts kind %j', (kind) => {
    expect(commandSchema.safeParse({ type: 'layout.tool', kind }).success).toBe(true);
  });

  it.each([{ type: 'layout.tool' }, { type: 'layout.tool', kind: 'arrow' }, { type: 'layout.tool', kind: 'bogus' }])('rejects %j', (cmd) => {
    expect(commandSchema.safeParse(cmd).success).toBe(false);
  });
});

/** The editing harness with a bridge that also logs setTool. */
function toolHarness() {
  const h = editingHarness();
  (h.bridge as unknown as { setTool: CanvasBridge['setTool'] }).setTool = async (kind) => { h.calls.push(['setTool', kind]); return true; };
  return h;
}

describe('EditingController tool mode', () => {
  it('arms the overlay through bridge.setTool and keeps EditingState.tool', async () => {
    const h = toolHarness();
    await h.ctl.setTool('ellipse');
    expect(h.calls).toEqual([['setTool', 'ellipse']]);
    expect(h.store.state.editing.tool).toBe('ellipse');
  });

  it('does not arm when the canvas cannot be edited', async () => {
    const h = toolHarness();
    h.store.patch('playback', { playing: true });
    await h.ctl.setTool('box');
    expect(h.calls).toEqual([]);
    expect(h.store.state.editing.tool).toBeNull();
  });

  it('disarms on the page tool message, and on place, which goes to the place listener', async () => {
    const h = toolHarness();
    const placed: unknown[] = [];
    h.ctl.onPlace((p) => placed.push(p));
    await h.ctl.setTool('box');
    h.ctl.canvasMessage(canvas({ type: 'tool', tool: null }));
    const afterTool = h.store.state.editing.tool;
    await h.ctl.setTool('box');
    h.ctl.canvasMessage(canvas({ type: 'place', tool: 'box', root: 's1', box: BOX }));
    await settle();
    expect([afterTool, h.store.state.editing.tool]).toEqual([null, null]);
    expect(placed).toEqual([{ type: 'place', tool: 'box', root: 's1', box: BOX }]);
    expect(h.ops).toEqual([]);
  });

  it('disarms with a status when the draw ended outside any scene', async () => {
    const h = toolHarness();
    await h.ctl.setTool('box');
    h.ctl.canvasMessage(canvas({ type: 'refused', id: null, reason: 'no-scene' }));
    expect(h.store.state.editing.tool).toBeNull();
    expect(h.store.state.status).toBe(NO_SCENE_STATUS);
  });

  it('ignores a place the host never armed', () => {
    const h = toolHarness();
    const placed: unknown[] = [];
    h.ctl.onPlace((p) => placed.push(p));
    h.ctl.canvasMessage(canvas({ type: 'place', tool: 'box', root: 's1', box: BOX }));
    expect(placed).toEqual([]);
  });
});

function buildSetup() {
  const store = new Store<AppState>(initialState);
  store.update((s) => ({ ...s, document: { ...s.document, holds: [HOLD] }, playback: { ...s.playback, selectedHold: 7 } }));
  const composed: ComposeParams[] = [];
  const applied: EditOp[] = [];
  const selected: [string, boolean][] = [];
  const unused = async (): Promise<never> => { throw new Error('not used by placeAt'); };
  // Options that later sprints make required (Arrange, Insert Image); placeAt never calls them.
  // Spread from a separate object so the base option set does not reject them as excess.
  const laterOptions = { stack: unused, chooseImage: unused };
  const ctl = new BuildController({
    ...laterOptions,
    store, editable: () => true, compose: unused, composeDuplicate: unused, element: unused,
    composeInsert: async (p) => { composed.push(p); return { op: INSERT_OP, ids: [`${p.root}-${p.kind}`] }; },
    clipboard: { get: () => undefined, set: () => {} } as never, activeRoot: async () => 'other', saveText: async () => {},
    selectAfterReload: (id, text) => { selected.push([id, text]); return () => {}; },
    apply: async (op) => { applied.push(op); return { ok: true } as never; },
  });
  return { store, ctl, composed, applied, selected };
}

describe('BuildController.placeAt', () => {
  it('composes an insert with the drawn box and the page root, as one undo step', async () => {
    const b = buildSetup();
    const ok = await b.ctl.placeAt('box', 's1', BOX);
    expect(ok).toBe(true);
    expect(b.composed).toEqual([{ intent: 'insert', kind: 'box', beat: 'tools.d4c', root: 's1', box: { x: 300, y: 250, w: 300, h: 150 } }]);
    expect(b.applied).toEqual([INSERT_OP]);
    expect(b.selected).toEqual([['s1-box', false]]);
  });

  it('uses the default size centred on the click for a zero box', async () => {
    const b = buildSetup();
    await b.ctl.placeAt('text', 's1', { left: 1202, top: 1000, width: 0, height: 0 });
    expect(b.composed).toEqual([{ intent: 'insert', kind: 'text', text: NEW_TEXT, beat: 'tools.d4c', root: 's1', at: { x: 1202, y: 1000 } }]);
    expect(b.selected).toEqual([['s1-text', true]]);
  });

  it('refuses without a selected hold, and an image until it can pick a file', async () => {
    const b = buildSetup();
    const image = await b.ctl.placeAt('image', 's1', BOX);
    const imageStatus = b.store.state.status;
    b.store.patch('playback', { selectedHold: null });
    const noBeat = await b.ctl.placeAt('box', 's1', BOX);
    expect([image, noBeat]).toEqual([false, false]);
    expect(imageStatus).toBe(IMAGE_TOOL_STATUS);
    expect(b.store.state.status).toBe(NO_BEAT_STATUS);
    expect(b.composed).toEqual([]);
  });
});
