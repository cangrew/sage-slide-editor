// CanvasBridge's multi-selection calls against a fake film, and EditingController.selectMany on top.
import { describe, expect, it } from 'vitest';
import { CanvasBridge } from '../src/main/canvas/canvas-bridge.ts';
import { EditingController, type EditingOptions } from '../src/main/canvas/editing-controller.ts';
import type { FilmHost } from '../src/main/films/film-host.ts';
import { Store } from '../src/main/state/store.ts';
import { initialState, type AppState } from '../src/shared/state.ts';

const info = (id: string) => ({ type: 'select', id, tag: 'div', left: 1, top: 2, width: 3, height: 4, fontSize: 16, movable: true, editable: false });
const json = (v: unknown) => JSON.stringify(v);

/** A film whose every call answers `result` (what the page's script returned). */
const film = (result: unknown) => ({ call: async () => result }) as unknown as FilmHost;

/** A film answering each call with the next of `results` (the last one repeats). */
const films = (...results: unknown[]) => ({ call: async () => (results.length > 1 ? results.shift() : results[0]) }) as unknown as FilmHost;

function editing(result: unknown, overlay = new CanvasBridge(film(result))) {
  const store = new Store<AppState>(initialState);
  store.patch('editing', { canEdit: true });
  const opts = {
    store, sidecar: { current: undefined }, canvas: { overlay, reload: () => {} },
    script: () => 'canvas.js', nativeUndo: () => {},
  } as unknown as EditingOptions;
  return { store, ctl: new EditingController(opts) };
}

describe('CanvasBridge multi-selection', () => {
  it('selectMany returns the primary and every member', async () => {
    const r = await new CanvasBridge(film([json(info('b')), json([info('a'), info('b')])])).selectMany(['b', 'a']);
    expect(r?.object?.id).toBe('b');
    expect(r?.items.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it.each([
    ['duplicate ids', [info('a'), info('a')]],
    ['an address', [info('g1>div.t'), info('b')]],
    ['a member that is not an object', [info('a'), 7]],
    ['more than MAX_CANVAS_ITEMS members', Array.from({ length: 501 }, (_, i) => info(`o${i}`))],
  ])('drops an items answer with %s', async (_, items) => {
    expect(await new CanvasBridge(film([json(info('a')), json(items)])).selectMany(['a'])).toBeNull();
    expect(await new CanvasBridge(film(json(items))).items()).toEqual([]);
  });

  it('answers null or empty when the overlay is off or the JSON is bad', async () => {
    expect(await new CanvasBridge(film(null)).selectMany(['a'])).toBeNull();
    expect(await new CanvasBridge(film('{not json')).items()).toEqual([]);
  });

  const box = (id: string, unit: number | null = 1) => ({ id, left: 10, top: 20, width: 30, height: 40, unit, movable: true, rect: { x: 10, y: 20, w: 30, h: 40 } });

  it('arrangeItems parses the page answer and sends a script that compiles', async () => {
    let body = '';
    const host = { call: async (b: string) => { body = b; return json([box('a'), { ...box('b'), position: 'relative' }]); } } as unknown as FilmHost;
    expect(await new CanvasBridge(host).arrangeItems()).toEqual([box('a'), { ...box('b'), position: 'relative' }]);
    expect(() => new Function(body)).not.toThrow();
  });

  it.each([
    ['a NaN unit (null in JSON)', [box('a'), box('b', null)]],
    ['more than MAX_CANVAS_ITEMS members', Array.from({ length: 501 }, (_, i) => box(`o${i}`))],
  ])('arrangeItems answers null for an answer with %s', async (_, items) => {
    expect(await new CanvasBridge(film(json(items))).arrangeItems()).toBeNull();
  });

  it('selectAll is false while the page has no SageCanvas.selectAll (D1.3 adds it)', async () => {
    expect(await new CanvasBridge(film(false)).selectAll()).toBe(false);
    expect(await new CanvasBridge(film(true)).selectAll()).toBe(true);
  });
});

describe('EditingController.selectMany', () => {
  it('keeps two or more members as the set, with the primary as the selection', async () => {
    const { store, ctl } = editing([json(info('b')), json([info('a'), info('b')])]);
    await ctl.selectMany(['b', 'a']);
    expect(store.state.editing.selection?.id).toBe('b');
    expect(ctl.selectedIds()).toEqual(['a', 'b']);
  });

  it('one member is a plain selection', async () => {
    const { store, ctl } = editing([json(info('a')), json([info('a')])]);
    await ctl.selectMany(['a']);
    expect(store.state.editing.multi).toEqual([]);
    expect(ctl.selectedIds()).toEqual(['a']);
  });

  it('a bad items answer changes nothing', async () => {
    const { store, ctl } = editing([json(info('a')), '{not json']);
    const before = store.state.editing;
    await ctl.selectMany(['a', 'b']);
    expect(store.state.editing).toBe(before);
  });

  it('a reload reselects the whole set, so its members are read again (a lock shows as locked)', async () => {
    // Arrange
    const locked = (id: string) => ({ ...info(id), locked: true });
    const bridge = new CanvasBridge(films(json(locked('b')), [json(locked('b')), json([locked('a'), locked('b')])]));
    const { store, ctl } = editing(null, bridge);
    const stale = [info('a'), info('b')].map((i) => ({ ...i, locked: false }));
    store.patch('editing', { selection: { ...info('b'), locked: false } as never, multi: stale as never });
    // Act
    ctl.booted(bridge);
    await new Promise((r) => setTimeout(r, 0));
    // Assert
    expect(store.state.editing.selection?.id).toBe('b');
    expect(store.state.editing.multi.map((i) => [i.id, i.locked])).toEqual([['a', true], ['b', true]]);
  });
});
