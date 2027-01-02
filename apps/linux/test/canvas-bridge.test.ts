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

function editing(result: unknown) {
  const store = new Store<AppState>(initialState);
  store.patch('editing', { canEdit: true });
  const opts = {
    store, sidecar: { current: undefined }, canvas: { overlay: new CanvasBridge(film(result)), reload: () => {} },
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
});

describe('CanvasBridge convertPlan', () => {
  /** A film that runs the page script against a fake SageCanvas whose every point is over #over. */
  const page = (over: string) => ({
    call: async (body: string, args: Record<string, unknown>) => {
      const chip = { id: over };
      const C = {
        on: true, el: () => ({ dataset: {} }), isArrow: () => true, arrowEnds: () => ({ from: { x: 890, y: 480 }, to: { x: 950, y: 500 } }),
        objectAt: () => chip, anchorAt: () => 'left', wires: { anchorPoint: () => ({ x: 885, y: 490 }) },
      };
      const document = { getElementById: () => chip };
      return new Function('window', 'document', ...Object.keys(args), body)({ SageCanvas: C }, document, ...Object.values(args));
    },
  }) as unknown as FilmHost;

  it('attaches only the to end when both ends are over one object', async () => {
    const plan = await new CanvasBridge(page('bugchip')).convertPlan('arr');
    expect(plan).toEqual({ to: 'bugchip', anchors: { to: 'left' }, d: 'M 890 480 L 885 490', heads: ['to'] });
  });

  it('says why there is no plan', async () => {
    expect(await new CanvasBridge(film(null)).convertPlan('arr')).toBe('the canvas cannot read it as a free arrow');
    expect(await new CanvasBridge(film(json({ anchors: {}, d: 'M 0 0 L 1 1', heads: [] }))).convertPlan('arr')).toBe('neither end is over an object with an id');
    expect(await new CanvasBridge(page('a'.repeat(200))).convertPlan('arr', { end: 'to', target: 'a'.repeat(200), anchor: 'left' })).toMatch(/^its plan is not valid/);
  });
});
