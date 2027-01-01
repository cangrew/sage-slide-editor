// canvas.js drawing scope (C1b) on the DIAGRAM page: a scaled drawing with a g wrapper, shapes,
// text and a Bezier path, a wire layer, an outermost svg and a CSS-rotated box.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hit, open, tmp, useCanvasHarness } from './canvas-harness.ts';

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
