// LayersController: when it probes, how it validates the page's snapshot, and Layers selection.
import { describe, expect, it } from 'vitest';
import type { CanvasBridge as Bridge } from '../src/main/canvas/canvas-bridge.ts';
import { CanvasBridge } from '../src/main/canvas/canvas-bridge.ts';
import { EditingController, type EditingOptions } from '../src/main/canvas/editing-controller.ts';
import type { FilmHost } from '../src/main/films/film-host.ts';
import { LayersController, parseLayersSnapshot } from '../src/main/layout/layers-controller.ts';
import { Store } from '../src/main/state/store.ts';
import { initialState, type AppState, type Hold } from '../src/shared/state.ts';

const hold = (index: number, at: number, chapter: string): Hold =>
  ({ index, at, label: `b${index}`, backup: false, chapter, beat: `${chapter}.b${index}` });
const HOLDS = [hold(1, 0, 'intro'), hold(2, 10, 'dfb'), hold(3, 20, 'dfb'), hold(4, 30, 'dfb')];

const row = (id: string, parent: string | null, root: string, bits: string, extra: Record<string, unknown> = {}) =>
  ({ id, parent, tag: 'div', kind: 'box', name: null, snippet: '', made: null, locked: false, z: null, root, bits, ...extra });
const snapshot = (times: readonly number[]) => ({
  times,
  rows: [row('c4', null, 'c4', '111'), row('stations', 'c4', 'c4', '111'), row('src1', 'stations', 'c4', '111', { made: 'claude' }),
    row('fifty-n', 'c4', 'c4', '001', { snippet: 'fifty' }), row('other', null, 'other', '000')],
});
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(answer: (times: readonly number[]) => unknown = snapshot, selected = ['stations'], hides = true) {
  const store = new Store<AppState>(initialState);
  const calls: string[] = [];
  const probes: (readonly number[])[] = [];
  const ctl = new LayersController({
    store,
    probe: async (times) => { probes.push(times); return answer(times); },
    seekHold: (index) => { calls.push(`seek ${index}`); },
    select: async (id) => { calls.push(`select ${id}`); },
    selectMany: async (ids) => { calls.push(`selectMany ${ids.join(',')}`); },
    selectedIds: () => selected,
    setHidden: async (ids) => { calls.push(`hide ${ids.join(',')}`); return hides; },
    log: (t) => { calls.push(`log ${t}`); },
  });
  ctl.start();
  const set = async (playback: Partial<AppState['playback']>, holds?: Hold[]) => {
    store.update((s) => ({ ...s, document: holds ? { ...s.document, holds } : s.document, playback: { ...s.playback, ...playback } }));
    store.flush();
    await tick();
  };
  const boot = (selectedHold: number | null = 2, holds = HOLDS) => set({ selectedHold }, [...holds]);
  return { store, ctl, calls, probes, set, boot };
}

describe('LayersController refresh', () => {
  it('probes the chapter holds on boot and fills the layers slice', async () => {
    const { store, probes, boot } = setup();
    await boot();
    expect(probes).toEqual([[10, 20, 30]]);
    const l = store.state.layers;
    expect(l.chapter).toBe('dfb');
    expect(l.rows.map((r) => r.id)).toEqual(['c4', 'fifty-n', 'stations', 'src1']);
    expect(l.rows.find((r) => r.id === 'src1')).toMatchObject({ parent: 'stations', depth: 2, made: 'claude', range: 'Always' });
    expect(l.rows.find((r) => r.id === 'fifty-n')).toMatchObject({ label: 'fifty', range: 'Hold 4', visible: [false, false, true] });
  });

  it('probes the chapter ahead on boot before the first hold', async () => {
    const { store, probes, boot } = setup();
    await boot(null, HOLDS.slice(1).map((h) => ({ ...h, at: h.at - 5 })));
    expect(probes).toEqual([[5, 15, 25]]);
    expect(store.state.layers.chapter).toBe('dfb');
  });

  it('probes again on a chapter change, not on a move inside the chapter', async () => {
    const { probes, set, boot } = setup();
    await boot();
    await set({ selectedHold: 3, t: 20 });
    expect(probes).toHaveLength(1);
    await set({ selectedHold: 1, t: 0 });
    expect(probes.at(-1)).toEqual([0]);
  });

  it('retries a probe the page did not answer once playback stops', async () => {
    let playing = false;
    const { store, probes, set, boot } = setup((t) =>
      (playing ? null : t.length === 1 ? { times: t, rows: [row('i1', null, 'i1', '1')] } : snapshot(t)));
    await boot();
    playing = true;
    await set({ playing, selectedHold: 1, t: 0 });
    expect(store.state.layers.chapter).toBe('dfb');
    playing = false;
    await set({ playing });
    expect(probes).toHaveLength(3);
    expect(store.state.layers.chapter).toBe('intro');
  });

  it('keeps the later snapshot when an earlier probe answers last', async () => {
    const waits: ((v: unknown) => void)[] = [];
    const { store, ctl, boot } = setup(() => new Promise((r) => waits.push(r)));
    void boot();
    const later = ctl.refresh();
    waits[1]!(snapshot([10, 20, 30]));
    await later;
    waits[0]!({ times: [10, 20, 30], rows: [row('c4', null, 'c4', '111')] });
    await tick();
    expect(store.state.layers.rows).toHaveLength(4);
    expect(waits).toHaveLength(2);
  });

  it('drops an oversized or malformed snapshot and keeps the rows it had', async () => {
    let bad: unknown = null;
    const { store, ctl, calls, boot } = setup((t) => bad ?? snapshot(t));
    await boot();
    const before = store.state.layers;
    const one = (extra: Record<string, unknown>, bits = '111') => ({ times: [10, 20, 30], rows: [row('c4', null, 'c4', bits, extra)] });
    const cases = [{ times: [10, 20, 30], rows: Array.from({ length: 2001 }, (_, i) => row(`o${i}`, null, `o${i}`, '111')) },
      one({ parent: 'x'.repeat(257) }), one({ name: 'n'.repeat(121) }), one({ made: 'someone' }), one({ z: Number.NaN }), one({}, '11'), 'junk'];
    for (const c of cases) {
      bad = c;
      await ctl.refresh();
      expect(store.state.layers).toBe(before);
    }
    expect(calls.filter((c) => c.startsWith('log')).length).toBe(cases.length);
  });

  it('leaves out rows with a bad id or root and lifts a child of a bad parent to the top', () => {
    const s = parseLayersSnapshot({
      times: [1],
      rows: [row('bad id', null, 'bad id', '1'), row('1a', null, 'c4', '1'), row('c4', null, 'c4', '1'),
        row('ok', 'a.b', 'c4', '1'), row('kid', 'bad id', 'c4', '1'), row('x', null, 'a:b', '1')],
    }, 1);
    expect(s?.map((o) => [o.id, o.parent])).toEqual([['c4', null], ['ok', null], ['kid', null]]);
  });

  it('parses a snippet of 120 code points and fills the probe defaults', () => {
    const s = parseLayersSnapshot({ times: [1], rows: [row('a', null, 'a', '1', { snippet: '\u{1F600}'.repeat(120) })] }, 1);
    expect(s?.[0]).toMatchObject({ name: '', z: 0, locked: false });
    expect(s?.[0]?.made).toBeUndefined();
  });
});

describe('LayersController select', () => {
  it('seeks to the hold that shows a hidden row before selecting it, and not for a visible row', async () => {
    const { ctl, calls, boot } = setup();
    await boot(2);
    await ctl.select('fifty-n');
    await ctl.select('src1');
    expect(calls).toEqual(['seek 4', 'select fifty-n', 'select src1']);
  });

  it('does not seek for a row visible at the hold last reached when the playhead sits between holds', async () => {
    const answer = (times: readonly number[]) => ({ times, rows: [row('c4', null, 'c4', '111'), row('mid', 'c4', 'c4', '011')] });
    const { ctl, calls, set } = setup(answer);
    await set({ selectedHold: null, t: 25 }, [...HOLDS]);
    await ctl.select('mid');
    expect(calls).toEqual(['select mid']);
  });

  it('adds a row first with selectMany when additive, and takes a selected row out', async () => {
    const { ctl, calls, boot } = setup(snapshot, ['stations', 'src1']);
    await boot(4);
    await ctl.select('c4', true);
    await ctl.select('src1', true);
    expect(calls).toEqual(['selectMany c4,stations,src1', 'selectMany stations']);
  });

  it('refuses a row that is not in the panel', async () => {
    const { ctl, boot } = setup();
    await boot();
    await expect(ctl.select('nope')).rejects.toThrow(/not in the Layers panel/);
  });
});

describe('CanvasBridge.layers', () => {
  it('returns the page snapshot parsed, or null', async () => {
    const film = (result: unknown) => ({ call: async () => result }) as unknown as FilmHost;
    expect(await new CanvasBridge(film(JSON.stringify({ times: [1], rows: [] }))).layers([1])).toEqual({ times: [1], rows: [] });
    expect(await new CanvasBridge(film(null)).layers([1])).toBeNull();
  });
});

describe('LayersController hide in editor', () => {
  it('toggles a row hidden on the canvas and in the slice, and sends no edit', async () => {
    const { store, ctl, calls, boot } = setup();
    await boot();
    await ctl.toggleHidden('stations');
    await ctl.toggleHidden('fifty-n');
    expect(store.state.layers.hidden).toEqual(['stations', 'fifty-n']);
    await ctl.toggleHidden('stations');
    expect(store.state.layers.hidden).toEqual(['fifty-n']);
    await ctl.showAll();
    expect(store.state.layers.hidden).toEqual([]);
    expect(calls).toEqual(['hide stations', 'hide stations,fifty-n', 'hide fifty-n', 'hide ']);
    await expect(ctl.toggleHidden('nope')).rejects.toThrow(/not in the Layers panel/);
  });

  it('keeps the hidden rows on a refresh of the chapter and shows them on a chapter change', async () => {
    const { store, ctl, calls, set, boot } = setup((t) => (t.length === 1 ? { times: t, rows: [row('i1', null, 'i1', '1')] } : snapshot(t)));
    await boot();
    await ctl.toggleHidden('src1');
    await ctl.refresh();
    expect(store.state.layers.hidden).toEqual(['src1']);
    await set({ selectedHold: 1, t: 0 });
    expect(store.state.layers.hidden).toEqual([]);
    expect(calls).toEqual(['hide src1', 'hide ']);
  });

  it('logs when the page refuses to hide', async () => {
    const { ctl, calls, boot } = setup(snapshot, ['stations'], false);
    await boot();
    await ctl.toggleHidden('stations');
    expect(calls).toEqual(['hide stations', 'log layers: the canvas did not hide stations']);
  });

  it('forgets a hidden id that is no longer a row on a refresh', async () => {
    let gone = false;
    const answer = (t: readonly number[]) => (gone ? { times: t, rows: snapshot(t).rows.filter((r) => r.id !== 'fifty-n') } : snapshot(t));
    const { store, ctl, calls, boot } = setup(answer);
    await boot();
    await ctl.toggleHidden('fifty-n');
    await ctl.toggleHidden('src1');
    gone = true;
    await ctl.refresh();
    expect(store.state.layers.hidden).toEqual(['src1']);
    expect(calls).toEqual(['hide fifty-n', 'hide fifty-n,src1', 'hide src1']);
  });

  it('is reapplied when the canvas reloads', async () => {
    const store = new Store<AppState>(initialState);
    store.update((s) => ({ ...s, editing: { ...s.editing, canEdit: true }, layers: { ...s.layers, hidden: ['src1'] } }));
    const calls: string[] = [];
    const bridge = {
      enable: async () => { calls.push('enable'); return null; },
      setHidden: async (ids: readonly string[]) => { calls.push(`hide ${ids.join(',')}`); return true; },
    } as unknown as Bridge;
    const opts = { store, script: () => 'canvas.js' } as unknown as EditingOptions;
    new EditingController(opts).booted(bridge);
    await tick();
    expect(calls).toEqual(['enable', 'hide src1']);
  });
});

describe('CanvasBridge.setHidden', () => {
  it('passes the ids to the page', async () => {
    const seen: unknown[] = [];
    const film = { call: async (body: string, args: unknown) => { seen.push(body.includes('setHidden'), args); return true; } } as unknown as FilmHost;
    expect(await new CanvasBridge(film).setHidden(['a'])).toBe(true);
    expect(seen).toEqual([true, { ids: ['a'] }]);
  });
});
