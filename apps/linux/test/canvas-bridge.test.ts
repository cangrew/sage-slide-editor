// CanvasBridge's multi-selection and scope calls against a fake film, and EditingController.selectMany on top.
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

/** A film that records each call's args and answers with `reply`. */
const fakeFilm = (reply: unknown = null) => {
  const calls: Record<string, unknown>[] = [];
  const film = { call: async (_body: string, args: Record<string, unknown>) => { calls.push(args); return reply; } };
  return { bridge: new CanvasBridge(film as unknown as FilmHost), calls };
};

describe('CanvasBridge scope arguments', () => {
  it('select keeps the scope when it is omitted and sets it when null or a key is given', async () => {
    const { bridge, calls } = fakeFilm();
    await bridge.select('a');
    await bridge.select('a', false, null);
    await bridge.select('a', true, 'dia>svg');
    expect(calls.map((c) => [c.keep, c.scope])).toEqual([[true, null], [false, null], [false, 'dia>svg']]);
  });

  it('enable keeps the scope when it is omitted, as select does', async () => {
    const { bridge, calls } = fakeFilm();
    await bridge.enable('src', 'a');
    await bridge.enable('src', null, null);
    await bridge.enable('src', 'a', 'dia>svg');
    expect(calls.map((c) => [c.keep, c.scope])).toEqual([[true, null], [false, null], [false, 'dia>svg']]);
  });
});

describe('CanvasBridge.diagramInfo', () => {
  const good = { scope: 'dia>svg', parent: 'dia>svg>g:1', centre: { x: 50, y: -25.5 }, scale: 0.25 };
  const infoFor = (d: unknown) => fakeFilm(JSON.stringify(d)).bridge.diagramInfo();

  it('passes a sane context through', async () => {
    expect(await infoFor(good)).toEqual(good);
    expect(await infoFor({ ...good, parent: 'r9' })).toEqual({ ...good, parent: 'r9' });
  });

  it('refuses hostile page output', async () => {
    const bad = [
      { ...good, scale: 0 }, { ...good, scale: -1 }, { ...good, scale: 1e300 },
      { ...good, centre: { x: 1e308, y: 0 } }, { ...good, centre: { x: 0, y: -2e7 } },
      { ...good, scope: 'x'.repeat(5000) }, { ...good, parent: 'a>b'.repeat(2000) },
      { ...good, scope: '' }, { ...good, parent: 'dia>svg>G' }, { ...good, parent: 'dia>>g' }, { ...good, scope: 'dia svg' },
      { ...good, parent: 'dia>svg>g:x' }, { ...good, scope: 'dia>svg"><script>' },
    ];
    for (const d of bad) expect(await infoFor(d)).toBeNull();
    expect(await fakeFilm('not json').bridge.diagramInfo()).toBeNull();
  });
});
