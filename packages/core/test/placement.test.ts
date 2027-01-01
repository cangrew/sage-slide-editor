import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pasteElement } from '../src/edit-html.ts';
import { sceneElements } from '../src/html.ts';
import { applyPatches, EditError } from '../src/patch.ts';
import { PASTE_OFFSET, STAGE, pasteOffset, defaultArrow, defaultBox, fitImage, newElementId, pasteIdMap } from '../src/placement.ts';
import { arrowParts, template } from '../src/primitives.ts';
import { REPO } from './helpers.ts';

describe('default placement', () => {
  it('centres every default box in the stage', () => {
    for (const kind of ['text', 'box', 'ellipse', 'image'] as const) {
      const b = defaultBox(kind);
      expect(b.w).toBeGreaterThan(0);
      expect(b.h).toBeGreaterThan(0);
      expect(b.x + b.w / 2).toBe(STAGE.w / 2);
      expect(b.y + b.h / 2).toBe(STAGE.h / 2);
      expect(() => template(kind, { id: 'n', box: b, src: 'assets/a.png' })).not.toThrow();
    }
    expect(defaultBox('ellipse').w).toBe(defaultBox('ellipse').h);
    expect(() => defaultBox('arrow' as never)).toThrow(/unknown primitive kind/);
  });

  it('gives a 320 px horizontal arrow centred in the stage', () => {
    const a = defaultArrow();
    expect(a).toEqual({ from: { x: 800, y: 540 }, to: { x: 1120, y: 540 } });
    expect(arrowParts(a.from, a.to, { head: 'end', width: 2 }).box.w).toBeGreaterThan(320);
  });

  it('pastes 24 px down and right', () => {
    expect(PASTE_OFFSET).toBe(24);
    expect(pasteOffset).toBe(PASTE_OFFSET);
  });
});

describe('fitImage', () => {
  it('scales a wide image down to 960 px wide, centred', () => {
    expect(fitImage(1920, 480)).toEqual({ x: 480, y: 420, w: 960, h: 240 });
  });

  it('scales a tall image down to 540 px high, centred', () => {
    expect(fitImage(400, 1080)).toEqual({ x: 860, y: 270, w: 200, h: 540 });
  });

  it('keeps a small image at its natural size and rounds odd ratios', () => {
    expect(fitImage(100, 50)).toEqual({ x: 910, y: 515, w: 100, h: 50 });
    const b = fitImage(1000, 333);
    expect(b.w).toBe(960);
    expect(b.h).toBe(319.68);
  });

  it('never rounds a thin image down to zero', () => {
    expect(fitImage(1e6, 1)).toMatchObject({ w: 960, h: 1 });
    expect(fitImage(1, Number.MAX_VALUE)).toMatchObject({ w: 1, h: 540 });
  });

  it('refuses a size that is not a positive finite number', () => {
    for (const [w, h] of [[0, 10], [10, -1], [Number.NaN, 10], [10, Infinity]]) expect(() => fitImage(w!, h!)).toThrow(/image size/);
  });
});

describe('pasteIdMap', () => {
  const fx = JSON.parse(readFileSync(path.join(REPO, 'tests/edit/paste-id-map.json'), 'utf8')) as { cases: { id: string; html: string; map: [string | null, string][] }[] };
  const scene = { path: 'scene.html', text: '<div class="scene" id="r"></div>' };

  it('matches the shared fixture and the ids pasteElement writes', () => {
    for (const c of fx.cases) {
      const map = pasteIdMap(c.id, c.html);
      expect(map).toEqual(c.map);
      const out = applyPatches(scene.text, pasteElement(scene, { id: c.id, root: 'r', html: c.html, dx: 0, dy: 0 }).patches);
      expect(sceneElements(out).slice(1).map((e) => e.id).filter(Boolean)).toEqual(map.map(([, n]) => n));
    }
  });

  it('refuses a fragment that is not one element', () => {
    expect(() => pasteIdMap('n', '<p></p><p></p>')).toThrow(/one top-level element/);
  });

  it('refuses exactly what pasteElement refuses, with the same error', () => {
    const bad: [string, string][] = [
      ['n', '<div><p id=a></p><p id=a></p></div>'],
      ['9bad', '<div></div>'],
      ['n', '<div id=a></div>junk'],
      ['n', '<div><p>'],
      ['n', '<div><script>x</script></div>'],
    ];
    for (const [id, html] of bad) {
      const caught = (f: () => unknown): unknown => { try { f(); } catch (e) { return e; } return undefined; };
      const err = caught(() => pasteElement(scene, { id, root: 'r', html, dx: 0, dy: 0 }));
      expect(err).toBeInstanceOf(EditError);
      expect(caught(() => pasteIdMap(id, html))).toMatchObject({ code: (err as EditError).code, message: (err as EditError).message });
    }
  });
});

describe('newElementId', () => {
  it('builds <root>-x-<kind>-<4hex> from rand', () => {
    expect(newElementId('c5', 'box', new Set(), () => 0)).toBe('c5-x-box-0000');
    expect(newElementId('c5', 'arrow', new Set(), () => 0.999999)).toBe('c5-x-arrow-ffff');
    expect(newElementId('c5', 'text', new Set(), () => 0x1a2b / 0x10000)).toBe('c5-x-text-1a2b');
  });

  it('avoids the taken set', () => {
    const taken = new Set(['c5-x-box-1a2b', 'c5-x-box-1a2c']);
    expect(newElementId('c5', 'box', taken, () => 0x1a2b / 0x10000)).toBe('c5-x-box-1a2d');
    expect(newElementId('c5', 'box', new Set(['c5-x-box-ffff']), () => 0.99999)).toBe('c5-x-box-0000');
    expect(newElementId('c5', 'image', new Set(['x'])).startsWith('c5-x-image-')).toBe(true);
  });

  it('throws when every id is taken, or on a bad root or kind', () => {
    const all = new Set(Array.from({ length: 0x10000 }, (_, i) => `r-x-box-${i.toString(16).padStart(4, '0')}`));
    expect(() => newElementId('r', 'box', all, () => 0)).toThrow(/no free id/);
    expect(() => newElementId('a b', 'box', new Set())).toThrow(/bad root/);
    expect(() => newElementId('r', 'blob' as never, new Set())).toThrow(/unknown kind/);
    expect(() => newElementId('r', 'box', new Set(), () => 1)).toThrow(/rand must/);
  });
});
