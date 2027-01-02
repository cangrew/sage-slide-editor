// The build feature: its commands' schemas and the controller's gate.
import { describe, expect, it } from 'vitest';
import { commandSchema } from '../src/shared/commands.ts';
import { isCanvasKey } from '../src/shared/commands/canvas.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { BuildController, MAX_LISTED_JS_REFS, PLAYING_STATUS, TEXT_EDITING_STATUS } from '../src/main/build/controller.ts';
import { installBuild } from '../src/main/build/install.ts';
import type { App } from '../src/main/app.ts';
import { EditingController, type EditingOptions } from '../src/main/canvas/editing-controller.ts';
import { CanvasController, type CanvasControllerOptions } from '../src/main/canvas/canvas-controller.ts';
import type { ComposeDeleteResult, ComposeParams } from '@sage/app-core/build-protocol';
import type { EditOp } from '@sage/app-core/edit-protocol';

const DELETE_OP: ComposeDeleteResult['op'] = { op: 'batch', args: { title: 'Delete', ops: [{ op: 'deleteElement', args: { id: 'c5-eye' } }] } };
const SELECTED = { id: 'c5-eye', tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: true };

type Compose = ConstructorParameters<typeof BuildController>[0]['compose'];

function setup(editable = true, jsRefs: ComposeDeleteResult['jsRefs'] = [], refuse?: string) {
  const store = new Store<AppState>(initialState);
  const gate = { editable };
  const calls: string[] = [];
  const composed: ComposeParams[] = [];
  const applied: EditOp[] = [];
  // The fake sidecar composes the delete; the fake editing side applies it.
  const compose: Compose = async (p) => {
    calls.push('compose'); composed.push(p);
    if (refuse) throw new Error(refuse);
    return { op: DELETE_OP, jsRefs };
  };
  const apply = async (op: EditOp) => { calls.push('apply'); applied.push(op); return { ok: true } as never; };
  const ctl = new BuildController({ store, editable: () => gate.editable, compose, apply });
  return { store, gate, ctl, calls, composed, applied };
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

  it('lists the JS references the delete leaves in the status line', async () => {
    // Arrange
    const refs = [
      { beat: 'tools.rr', file: 'beats/tools.js', range: [596, 637] as [number, number], method: 'in', sel: '#c5-eye' },
      { beat: 'results.rq1', file: 'beats/results.js', range: [261, 359] as [number, number], method: 'out', sel: null },
    ];
    const { store, ctl } = setup(true, refs);
    // Act
    await ctl.delete('c5-eye');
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
    await ctl.delete('c5-eye');
    // Assert
    expect(store.state.status).toBe('Deleted #c5-eye; JS still refers to it: b beats/b.js in, b beats/b.js in, b beats/b.js in, and 2 more');
  });

  it('reports a refused compose as an error and applies nothing', async () => {
    // Arrange
    const { store, ctl, applied } = setup(true, [], '#stage is a scene root');
    // Act
    const done = await ctl.delete('stage');
    // Assert
    expect(done).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.error).toBe('Could not delete #stage: #stage is a scene root');
  });
});

function editing() {
  const store = new Store<AppState>(initialState);
  const opts = {
    store, sidecar: { current: undefined }, canvas: { overlay: undefined, reload: () => {} },
    script: () => undefined, nativeUndo: () => {},
  } as unknown as EditingOptions;
  const ctl = new EditingController(opts);
  const asked: string[] = [];
  ctl.onDelete((id) => { asked.push(id); });
  return { store, ctl, asked };
}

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
