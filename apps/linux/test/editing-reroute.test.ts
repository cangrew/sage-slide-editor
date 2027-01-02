// Stale connectors in the app (C5.10): the overlay's `connectors` message sets a status line,
// Reroute All sends one batch for the connectors with ids, and an id-less one reroutes alone.
import { describe, expect, it, vi } from 'vitest';
import { MAX_BATCH_OPS, type EditOp, type EditResult } from '@sage/app-core/edit-protocol';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { EditingController, type EditingOptions } from '../src/main/canvas/editing-controller.ts';

const D1 = 'M 500 200 L 1200 200', D2 = 'M 300 300 L 300 600', D3 = 'M 0 0 L 10 10';

function setup() {
  const store = new Store<AppState>(initialState);
  const opts = { store, sidecar: {}, canvas: { overlay: undefined, reload: vi.fn() }, script: () => undefined, nativeUndo: () => {} };
  const ctl = new EditingController(opts as unknown as EditingOptions);
  const sent: EditOp[] = [];
  vi.spyOn(ctl.edits, 'perform').mockImplementation(async (op) => { sent.push(op); return { ok: true, diagnostics: [] } as unknown as EditResult; });
  ctl.canvasMessage({ kind: 'canvas', type: 'connectors', stale: [{ id: 'w1', d: D1 }, { id: 's1-x-wires>path', d: D2 }, { id: 'w2', d: D3 }] });
  return { store, ctl, sent };
}

describe('stale connectors', () => {
  it('reports the stale connectors in the status line, counting the id-less ones', () => {
    // Arrange, Act
    const { store, ctl } = setup();
    // Assert
    expect(store.state.status).toBe('3 connectors no longer meet their elements (1 without an id: reroute it on its own)');
    ctl.canvasMessage({ kind: 'canvas', type: 'connectors', stale: [] });
    expect(store.state.status).toBeNull();
  });

  it('rerouteAll gives one batch of setSvgAttrs(d) with no address', async () => {
    // Arrange
    const { ctl, sent } = setup();
    // Act
    await ctl.rerouteAll();
    // Assert
    expect(sent).toEqual([{ op: 'batch', args: { title: 'Reroute Connectors', ops: [
      { op: 'setSvgAttrs', args: { id: 'w1', attrs: { d: D1 } } },
      { op: 'setSvgAttrs', args: { id: 'w2', attrs: { d: D3 } } },
    ] } }]);
  });

  it('an id-less connector reroutes alone: one addressed setSvgAttrs', async () => {
    // Arrange
    const { ctl, sent, store } = setup();
    // Act
    await ctl.reroute('s1-x-wires>path');
    await ctl.reroute('nope');
    // Assert
    expect(sent).toEqual([{ op: 'setSvgAttrs', args: { id: 's1-x-wires>path', attrs: { d: D2 } } }]);
    expect(store.state.status).toBe('"nope" is not a stale connector.');
  });

  it('rerouteAll with only id-less connectors sends nothing and says why', async () => {
    // Arrange
    const { ctl, sent, store } = setup();
    ctl.canvasMessage({ kind: 'canvas', type: 'connectors', stale: [{ id: 'a>path', d: D1 }] });
    // Act
    await ctl.rerouteAll();
    // Assert
    expect(sent).toEqual([]);
    expect(store.state.status).toBe('1 connector no longer meets its elements (1 without an id: reroute it on its own)');
  });
});

describe('stale connectors across loads', () => {
  it('resuming after a presentation clears the old list before the page reports again', async () => {
    // Arrange
    const { ctl, sent, store } = setup();
    const enable = vi.fn(async () => null);
    Object.assign((ctl as unknown as { opts: EditingOptions }).opts, { canvas: { overlay: { enable, disable: () => {} }, reload: vi.fn() }, script: () => 'js' });
    store.update((s) => ({ ...s, editing: { ...s.editing, canEdit: true } }));
    // Act: the fixed page has nothing stale, so it posts nothing
    ctl.resume();
    await Promise.resolve();
    await ctl.rerouteAll();
    // Assert
    expect(enable).toHaveBeenCalledOnce();
    expect(store.state.status).toBeNull();
    expect(sent).toEqual([]);
  });

  it('reset clears the stale list and its status line', async () => {
    // Arrange
    const { ctl, sent, store } = setup();
    // Act
    ctl.reset();
    await ctl.rerouteAll();
    // Assert
    expect(store.state.status).toBeNull();
    expect(sent).toEqual([]);
  });

  it('says Reroute All fixes at most MAX_BATCH_OPS at a time', () => {
    // Arrange
    const { ctl, store } = setup();
    const stale = Array.from({ length: MAX_BATCH_OPS + 2 }, (_, i) => ({ id: `w${i}`, d: D1 }));
    // Act
    ctl.canvasMessage({ kind: 'canvas', type: 'connectors', stale });
    // Assert
    expect(store.state.status).toBe(`${MAX_BATCH_OPS + 2} connectors no longer meet their elements (Reroute All fixes ${MAX_BATCH_OPS} at a time)`);
  });
});
