// canvas.js drawing scope (C1b) on the DIAGRAM page: a scaled drawing with a g wrapper, shapes,
// text and a Bezier path, a wire layer, an outermost svg and a CSS-rotated box.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { at, hit, msgs, open, sel, tmp, useCanvasHarness } from './canvas-harness.ts';

useCanvasHarness();

describe('the DIAGRAM page', () => {
  it('loads, and the drawing scope is off unless enable() asks for it', async () => {
    const p = await open(path.join(tmp, 'diagram.html'));
    expect(await p.evaluate(() => (window as any).SageCanvas.opts.diagram)).toBe(false);
    expect(await p.evaluate(() => document.querySelectorAll('#dia svg > g > rect, #dia svg > g > circle, #dia svg > text, #dia svg > path').length)).toBe(4);
    // a drawing, the outermost svg and the rotated box are selected whole, as before
    expect(await p.evaluate(() => document.getElementById('s1')!.firstElementChild!.id)).toBe('s1-x-wires');
    expect(await hit(p, 470, 150)).toBe('dia');
    expect(await hit(p, 180, 140)).toBe('dia'); // inside the rect
    expect(await hit(p, 382, 235)).toBe('dia'); // on the Bezier path
    expect(await hit(p, 1250, 200)).toBe('bare');
    expect(await hit(p, 800, 800)).toBe('rot');
    expect(await p.evaluate(() => getComputedStyle(document.getElementById('rot')!).transform)).not.toBe('none');
    await p.close();
    const q = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    expect(await q.evaluate(() => (window as any).SageCanvas.opts.diagram)).toBe(true);
    await q.close();
  });
});

describe('the drawing scope (C1.3a)', () => {
  /** The last select message since the previous call. */
  const lastSelect = async (p: Page) => (await msgs(p)).filter((m) => m.type === 'select').pop();
  const dbl = async (p: Page, x: number, y: number) => { const c = await at(p, x, y); await p.mouse.dblclick(c.x, c.y); };
  const click = async (p: Page, x: number, y: number) => { const c = await at(p, x, y); await p.mouse.click(c.x, c.y); };

  it('changes nothing without the option: a double-click selects the object holding the drawing, with no scope field', async () => {
    const p = await open(path.join(tmp, 'diagram.html'));
    await dbl(p, 180, 140);
    const all = await msgs(p);
    expect(all.filter((m) => m.type === 'select').pop()?.id).toBe('dia');
    expect(all.some((m) => 'scope' in m)).toBe(false);
    expect(await p.evaluate(() => (window as any).SageCanvas.scope)).toBe(null);
    expect(await hit(p, 180, 140)).toBe('dia');
    await p.close();
  });

  it('a double-click enters the drawing and selects the part under the pointer by address', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await dbl(p, 180, 140);
    expect(sel(await lastSelect(p))).toMatchObject({ id: 'dia>svg>g>rect', tag: 'rect', scope: 'dia>svg', movable: false, editable: false });
    expect(await p.evaluate(() => (window as any).SageCanvas.scope)).toBe('dia>svg');
    // inside the scope the chain starts below the drawing: the g, then its shapes
    expect(await hit(p, 380, 140)).toBe('dia>svg>g');
    await click(p, 380, 140); // a sibling in the same group
    expect((await lastSelect(p))?.id).toBe('dia>svg>g>circle');
    await click(p, 120, 258);
    expect((await lastSelect(p))?.id).toBe('dia>svg>text');
    await p.close();
  });

  it('an outside press leaves the scope, and the select message reports scope null', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await dbl(p, 180, 140);
    expect((await lastSelect(p))?.scope).toBe('dia>svg');
    await click(p, 800, 800);
    expect(sel(await lastSelect(p))).toMatchObject({ id: 'rot', scope: null });
    expect(await p.evaluate(() => (window as any).SageCanvas.scope)).toBe(null);
    expect(await hit(p, 180, 140)).toBe('dia');
    await click(p, 1800, 1000); // empty stage
    expect(await lastSelect(p)).toEqual({ type: 'select', id: null, scope: null });
    await p.close();
  });

  it('enterDiagram takes an svg drawing by key and leaveDiagram returns it', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    expect(await p.evaluate(() => (window as any).SageCanvas.enterDiagram('rot'))).toBe(false);
    expect(await p.evaluate(() => (window as any).SageCanvas.enterDiagram('bare'))).toBe(true);
    expect(await hit(p, 1250, 200)).toBe('bare>rect');
    expect(await p.evaluate(() => (window as any).SageCanvas.leaveDiagram())).toBe('bare');
    expect(await hit(p, 1250, 200)).toBe('bare');
    await p.close();
  });
});
