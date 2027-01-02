import { describe, expect, it } from 'vitest';
import { chapterRows, labelOf, rangeText, revealHold, visibleAt, type LayerObject, type LayerRow } from '../src/layers.ts';

// A layers probe snapshot of the dfb chapter (fixtures/issta26/scenes/dfb.html), in document
// order, probed at three holds. bits has one character per probed time.
const o = (id: string, parent: string | null, root: string, bits: string, extra: Partial<LayerObject> = {}): LayerObject => ({
  id, parent, root, bits, tag: 'div', kind: 'element', name: '', snippet: '', locked: false, z: 0, positioned: false, ...extra,
});
const dfb: LayerObject[] = [
  o('dfb', null, 'dfb', '100', { kind: 'scene' }),
  o('dfb-eye', 'dfb', 'dfb', '100', { snippet: 'Part two' }),
  o('dfb-h', 'dfb', 'dfb', '100', { tag: 'h1', snippet: 'DroidFixBench', made: 'app' }),
  o('dfb-s', 'dfb', 'dfb', '100', { tag: 'p', snippet: 'A benchmark for program repair' }),
  o('c4', null, 'c4', '011', { kind: 'scene' }),
  o('c4-eye', 'c4', 'c4', '011', { snippet: 'Building DroidFixBench' }),
  o('bugchip', 'c4', 'c4', '001', { snippet: 'bug', name: 'Bug chip', made: 'claude', z: 1 }),
  o('needlines', 'c4', 'c4', '011', { tag: 'svg' }),
  o('nl1', 'needlines', 'c4', '011', { tag: 'path' }),
  o('nl2', 'needlines', 'c4', '011', { tag: 'path' }),
  o('stations', 'c4', 'c4', '000'),
  o('src1', 'stations', 'c4', '000', { snippet: 'AndroR2+ 80 reports' }),
];
const other = o('tools', null, 'tools', '000', { kind: 'scene' });
const ids = (rows: readonly LayerRow[]): string[] => rows.map((r) => r.id);
const find = (rows: readonly LayerRow[], id: string): LayerRow | undefined =>
  rows.map((r) => (r.id === id ? r : find(r.children, id))).find((r) => r !== undefined);

describe('chapterRows', () => {
  const rows = chapterRows([...dfb, other], ['dfb', 'c4']);

  it('builds the two-root dfb chapter', () => {
    expect(ids(rows)).toStrictEqual(['c4', 'dfb']);
    expect(rows.map((r) => r.depth)).toStrictEqual([0, 0]);
    expect(find(rows, 'tools')).toBeUndefined();
    expect(find(rows, 'src1')?.depth).toBe(2);
  });

  it('orders every level in reverse document order', () => {
    expect(ids(rows[0]!.children)).toStrictEqual(['stations', 'needlines', 'bugchip', 'c4-eye']);
    expect(ids(find(rows, 'needlines')!.children)).toStrictEqual(['nl2', 'nl1']);
    expect(ids(rows[1]!.children)).toStrictEqual(['dfb-s', 'dfb-h', 'dfb-eye']);
  });

  it('carries made, labels and visibility through', () => {
    expect(find(rows, 'bugchip')).toMatchObject({ made: 'claude', label: 'Bug chip', locked: false, z: 1, visible: [false, false, true] });
    expect(find(rows, 'dfb-h')?.made).toBe('app');
    expect(find(rows, 'nl1')?.made).toBeUndefined();
  });

  it('an object whose parent is outside the chapter is a top-level row', () => {
    const r = chapterRows([o('x', 'gone', 'dfb', '1')], ['dfb']);
    expect(ids(r)).toStrictEqual(['x']);
  });

  it('a nested duplicate id keeps the first object and does not recurse', () => {
    const r = chapterRows([o('a', null, 'r', '1'), o('b', 'a', 'r', '1'), o('a', 'b', 'r', '1')], ['r']);
    expect(ids(r)).toStrictEqual(['a']);
    expect(ids(r[0]!.children)).toStrictEqual(['b']);
    expect(r[0]!.children[0]!.children).toStrictEqual([]);
  });

  it('duplicate siblings show once', () => {
    const r = chapterRows([o('a', null, 'r', '1'), o('a', null, 'r', '1'), o('k', 'a', 'r', '1')], ['r']);
    expect(ids(r)).toStrictEqual(['a']);
    expect(ids(r[0]!.children)).toStrictEqual(['k']);
  });

  it('a parent cycle becomes top-level rows', () => {
    const r = chapterRows([o('a', 'b', 'r', '1'), o('b', 'a', 'r', '1')], ['r']);
    expect(ids(r)).toStrictEqual(['a']);
    expect(ids(r[0]!.children)).toStrictEqual(['b']);
  });
});

describe('labelOf', () => {
  it('prefers data-name, then the snippet, then the id', () => {
    expect(labelOf(o('a', null, 'r', '', { name: 'Chip', snippet: 'bug' }))).toBe('Chip');
    expect(labelOf(o('a', null, 'r', '', { name: '  ', snippet: ' bug ' }))).toBe('bug');
    expect(labelOf(o('a', null, 'r', ''))).toBe('a');
  });
});

describe('visibility', () => {
  const rows = chapterRows(dfb, ['dfb', 'c4']);
  const holds = [4, 5, 6];

  it('rangeText names the holds where a row shows', () => {
    expect(rangeText(find(rows, 'dfb')!, holds)).toBe('Hold 4');
    expect(rangeText(find(rows, 'c4')!, holds)).toBe('Holds 5-6');
    expect(rangeText(find(rows, 'stations')!, holds)).toBe('Hidden');
    expect(rangeText({ ...find(rows, 'dfb')!, visible: [true, true, true] }, holds)).toBe('Always');
    expect(rangeText({ ...find(rows, 'dfb')!, visible: [true, false, true] }, holds)).toBe('Holds 4, 6');
  });

  it('rangeText joins only consecutive hold numbers', () => {
    const row = find(rows, 'dfb')!;
    expect(rangeText({ ...row, visible: [true, true, false] }, [4, 4, 5])).toBe('Hold 4');
    expect(rangeText({ ...row, visible: [true, true, false] }, [2, 4, 5])).toBe('Holds 2, 4');
  });

  it('visibleAt reads one probed time', () => {
    const chip = find(rows, 'bugchip')!;
    expect([0, 1, 2, 3].map((i) => visibleAt(chip, i))).toStrictEqual([false, false, true, false]);
  });

  it('revealHold prefers the next visible hold', () => {
    const row = { ...find(rows, 'dfb')!, visible: [true, false, false, true] };
    expect(revealHold(row, 1)).toBe(3);
    expect(revealHold(row, 0)).toBe(0);
    expect(revealHold({ ...row, visible: [true, false, false] }, 1)).toBe(0);
    expect(revealHold(find(rows, 'stations')!, 0)).toBeUndefined();
  });

  it('revealHold treats a non-finite start as time 0', () => {
    const row = { ...find(rows, 'dfb')!, visible: [true] };
    expect(revealHold(row, Number.NaN)).toBe(0);
  });
});
