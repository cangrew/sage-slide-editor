import { describe, expect, it } from 'vitest';
import { CanvasBridge } from '../src/main/canvas/canvas-bridge.ts';
import type { FilmHost } from '../src/main/films/film-host.ts';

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
