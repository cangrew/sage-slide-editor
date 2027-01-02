// LayersController: when it probes, how it validates the page's snapshot, and Layers selection.
import { describe, expect, it } from 'vitest';
import { CanvasBridge } from '../src/main/canvas/canvas-bridge.ts';
import type { FilmHost } from '../src/main/films/film-host.ts';
import { LayersController, parseLayersSnapshot } from '../src/main/layout/layers-controller.ts';
import { Store } from '../src/main/state/store.ts';
import { initialState, type AppState, type Hold } from '../src/shared/state.ts';

const hold = (index: number, at: number, chapter: string): Hold =>
  ({ index, at, label: `b${index}`, backup: false, chapter, beat: `${chapter}.b${index}` });
const HOLDS = [hold(1, 0, 'intro'), hold(2, 10, 'dfb'), hold(3, 20, 'dfb'), hold(4, 30, 'dfb')];

const row = (id: string, parent: string | null, root: string, bits: string, extra: Record<string, unknown> = {}) =>
  ({ id, parent, tag: 'div', kind: 'box', name: null, snippet: '', made: null, locked: false, z: null, root, bits, ...extra });
const snapshot = (times: number[]) => ({
  times,
  rows: [
    row('c4', null, 'c4', '111'),
    row('stations', 'c4', 'c4', '111'),
    row('src1', 'stations', 'c4', '111', { made: 'claude' }),
    row('fifty-n', 'c4', 'c4', '001', { snippet: 'fifty' }),
    row('other', null, 'other', '000'),
  ],
});

function setup(answer: (times: readonly number[]) => unknown = snapshot as never) {
  const store = new Store<AppState>(initialState);
  const calls: string[] = [];
  const probes: (readonly number[])[] = [];
  const ctl = new LayersController({
    store,
    probe: async (times) => { probes.push(times); return answer(times); },
    seekHold: (index) => { calls.push(`seek ${index}`); },
    select: async (id) => { calls.push(`select ${id}`); },
    selectMany: async (ids) => { calls.push(`selectMany ${ids.join(',')}`); },
    selectedIds: () => ['stations'],
    log: (t) => { calls.push(`log ${t}`); },
  });
  ctl.start();
  const boot = async (selectedHold = 2) => {
    store.update((s) => ({ ...s, document: { ...s.document, holds: [...HOLDS] }, playback: { ...s.playback, selectedHold } }));
    store.flush();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { store, ctl, calls, probes, boot };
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

  it('probes again on a chapter change and on a rebuild, not on a move inside the chapter', async () => {
    const { store, ctl, probes, boot } = setup();
    await boot();
    store.patch('playback', { selectedHold: 3, t: 20 });
    store.flush();
    expect(probes).toHaveLength(1);
    store.patch('playback', { selectedHold: 1 });
    store.flush();
    expect(probes.at(-1)).toEqual([0]);
    await ctl.refresh(); // what the rebuilt hook calls
    expect(probes).toHaveLength(3);
  });

  it('drops an oversized or malformed snapshot and keeps the rows it had', async () => {
    let bad: unknown = null;
    const { store, ctl, calls, boot } = setup((t) => bad ?? snapshot(t as number[]));
    await boot();
    const before = store.state.layers;
    const cases: unknown[] = [
      { times: [10, 20, 30], rows: Array.from({ length: 2001 }, (_, i) => row(`o${i}`, null, `o${i}`, '111')) },
      { times: [10, 20, 30], rows: [row('c4', null, 'c4', '111', { parent: 'x'.repeat(257) })] },
      { times: [10, 20, 30], rows: [row('c4', null, 'c4', '111', { name: 'n'.repeat(121) })] },
      { times: [10, 20, 30], rows: [row('c4', null, 'c4', '111', { made: 'someone' })] },
      { times: [10, 20, 30], rows: [row('c4', null, 'c4', '111', { z: Number.NaN })] },
      { times: [10, 20, 30], rows: [row('c4', null, 'c4', '11')] },
      'not a snapshot',
    ];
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
  it('seeks to the hold that shows a hidden row, then selects it', async () => {
    const { ctl, calls, boot } = setup();
    await boot(2);
    await ctl.select('fifty-n');
    expect(calls).toEqual(['seek 4', 'select fifty-n']);
  });

  it('selects a visible row without seeking', async () => {
    const { ctl, calls, boot } = setup();
    await boot(3);
    await ctl.select('src1');
    expect(calls).toEqual(['select src1']);
  });

  it('adds the row to the selection with selectMany when additive', async () => {
    const { ctl, calls, boot } = setup();
    await boot(4);
    await ctl.select('src1', true);
    expect(calls).toEqual(['selectMany stations,src1']);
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
