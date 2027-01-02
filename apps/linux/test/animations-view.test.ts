import { describe, expect, it } from 'vitest';
import { SpineSnapshot } from '@sage/app-core/inspector';
import type { PresetCardView } from '../src/shared/state/animations.ts';
import { animTarget, beatRowCount, knownPresets, paneRows, rowView } from '../src/renderer/src/animations/animations-view.ts';

const { chapters } = SpineSnapshot.parse(JSON.stringify({
  chapters: [{
    id: 'line', label: 'The line', beats: [
      {
        id: 'title', label: 'Title', builds: [
          { sel: '#box', effect: 'in', t: 0 },
          { sel: '#box', preset: 'fly-in', start: 'after' },
          { sel: '#dot', preset: 'gone', start: 'after' },
          { sel: '#box', effect: 'out', start: 'after' },
          42,
        ],
      },
      { id: 'end', label: 'End', builds: [{ sel: '#box', preset: 'pulse', t: 1 }] },
    ],
  }],
}));
const catalog: PresetCardView[] = [
  { id: 'fly-in', name: 'Fly In', category: 'entrance', scope: 'builtin', description: null },
  { id: 'pulse', name: 'Pulse', category: 'emphasis', scope: 'library', description: null },
];

describe('animations view', () => {
  it('labels each row and picks its icon by kind', () => {
    const rows = paneRows({ mode: 'beat', chapters, ref: 'line.title', elementId: null, catalog, catalogReady: true });
    expect(rows.map(rowView).map(({ label, icon, detail }) => ({ label, icon, detail }))).toStrictEqual([
      { label: 'Appear', icon: 'entrance', detail: '#box' },
      { label: 'fly-in', icon: 'entrance', detail: '#box' },
      { label: 'gone', icon: 'unknown', detail: '#dot, missing preset' },
      { label: 'Disappear', icon: 'exit', detail: '#box' },
      { label: 'Invalid step', icon: 'invalid', detail: 'no target' },
    ]);
  });

  it('gives each icon a glyph and each row a stable key', () => {
    const [row] = paneRows({ mode: 'beat', chapters, ref: 'line.end', elementId: null, catalog, catalogReady: true });
    expect(rowView(row!)).toMatchObject({ key: 'build:line.end:0', icon: 'emphasis', glyph: '✦', locked: false });
  });

  it('lists an element across beats in element mode', () => {
    const rows = paneRows({ mode: 'element', chapters, ref: null, elementId: 'box', catalog, catalogReady: true });
    expect(rows.map((r) => `${r.beat}:${r.label}`)).toStrictEqual(['line.title:Appear', 'line.title:fly-in', 'line.title:Disappear', 'line.end:pulse']);
  });

  it('has no rows without a beat, an element or a spine', () => {
    expect(paneRows({ mode: 'beat', chapters, ref: null, elementId: 'box', catalog, catalogReady: true })).toStrictEqual([]);
    expect(paneRows({ mode: 'element', chapters, ref: 'line.title', elementId: null, catalog, catalogReady: true })).toStrictEqual([]);
    expect(paneRows({ mode: 'beat', chapters: null, ref: 'line.title', elementId: null, catalog, catalogReady: true })).toStrictEqual([]);
  });

  it('does not flag presets as missing until the catalog is ready', () => {
    const rows = paneRows({ mode: 'beat', chapters, ref: 'line.title', elementId: null, catalog: [], catalogReady: false });
    expect(rows.map(rowView).slice(1, 3).map(({ icon, detail }) => ({ icon, detail }))).toStrictEqual([
      { icon: 'preset', detail: '#box' }, { icon: 'preset', detail: '#dot' },
    ]);
  });

  it('counts a beat for the inspector link', () => {
    expect(beatRowCount(chapters, 'line.title', catalog)).toBe(5);
  });

  it('maps the catalog by preset id', () => {
    expect([...knownPresets(catalog)]).toStrictEqual([['fly-in', 'entrance'], ['pulse', 'emphasis']]);
  });

  it('targets only plain element ids, not addresses of unnamed elements', () => {
    expect(animTarget({ id: 'box' })).toBe('box');
    expect(animTarget({ id: 'g1>div.t' })).toBeNull();
    expect(animTarget(null)).toBeNull();
    for (const id of ['1box', 'hero.title', 'a b']) expect(animTarget({ id })).toBeNull();
    expect(animTarget({ id: '_hero-2' })).toBe('_hero-2');
  });
});
