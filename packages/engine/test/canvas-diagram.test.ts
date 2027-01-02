// canvas.js drawing scope (C1b) on the DIAGRAM page: a scaled drawing with a g wrapper, shapes,
// text and a Bezier path, a wire layer, an outermost svg and a CSS-rotated box.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { at, drag, handle, hit, msgs, open, sel, style, tmp, useCanvasHarness } from './canvas-harness.ts';

// The synthetic pages are enough here, so the ISSTA talk is not compiled.
useCanvasHarness({ build: false });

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
    // the rect and the path really are under those points, and the wire layer takes no hits
    const under = async (x: number, y: number) => { const c = await at(p, x, y); return p.evaluate(([x, y]) => document.elementsFromPoint(x, y).map((e) => e.localName), [c.x, c.y] as const); };
    expect(await under(180, 140)).toContain('rect');
    expect(await under(382, 235)).toContain('path');
    expect(await under(550, 500)).not.toContain('path');
    expect(await hit(p, 550, 500)).toBeNull();
    expect(fs.existsSync(path.join(tmp, 'build'))).toBe(false);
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

  it('refuses a full-stage background drawing and one under #slideno', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => {
      const s1 = document.getElementById('s1')!;
      s1.insertAdjacentHTML('afterbegin', '<svg viewBox="0 0 1920 1080" style="position:absolute;left:0;top:0;width:1920px;height:1080px"><rect x="1500" y="800" width="400" height="200" fill="#999"/></svg>');
      document.querySelector('.stage')!.insertAdjacentHTML('beforeend', '<div id="slideno" style="position:absolute;left:10px;top:1000px"><svg width="60" height="60"><circle cx="30" cy="30" r="30"/></svg></div>');
    });
    await dbl(p, 1700, 900);
    expect(await p.evaluate(() => (window as any).SageCanvas.scope)).toBe(null);
    expect((await msgs(p)).some((m) => m.scope)).toBe(false);
    await dbl(p, 40, 1030);
    expect(await p.evaluate(() => (window as any).SageCanvas.scope)).toBe(null);
    expect((await msgs(p)).some((m) => m.scope || String(m.id).startsWith('slideno'))).toBe(false);
    await p.close();
  });

  it('leaving the scope without a selection change still reports scope null', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await dbl(p, 180, 140);
    await click(p, 300, 270); // nothing painted, inside the drawing
    expect(await lastSelect(p)).toEqual({ type: 'select', id: null, scope: 'dia>svg' });
    await click(p, 1800, 1000); // the empty stage
    expect(await lastSelect(p)).toEqual({ type: 'select', id: null, scope: null });
    await p.close();
  });

  it('a drawing that stops showing is left when the film is rechecked, with or without a part selected', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    const hideAndRecheck = (shown: string) => p.evaluate((d) => {
      document.getElementById('dia')!.style.display = d;
      (window as any).SageCanvas.revalidate();
    }, shown);
    await dbl(p, 180, 140);
    await hideAndRecheck('none');
    expect(await lastSelect(p)).toEqual({ type: 'select', id: null, scope: null });
    await hideAndRecheck('');
    await dbl(p, 180, 140);
    await click(p, 300, 270); // nothing painted, inside the drawing
    await hideAndRecheck('none');
    expect(await lastSelect(p)).toEqual({ type: 'select', id: null, scope: null });
    expect(await p.evaluate(() => (window as any).SageCanvas.scope)).toBe(null);
    await p.close();
  });

  it('hover outside the scope predicts the click, and adopt renames the scope', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await dbl(p, 180, 140);
    const c = await at(p, 800, 800);
    await p.mouse.move(c.x, c.y);
    await p.waitForFunction(() => (window as any).SageCanvas.hover === 'rot');
    expect(await p.evaluate(() => (window as any).SageCanvas.adopt('dia>svg', 'dsvg'))).toBe(true);
    expect(await p.evaluate(() => (window as any).SageCanvas.scope)).toBe('dsvg');
    await p.close();
  });

  it('a press on an object over the drawing box, or off a rotated drawing, leaves the scope', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => {
      const s1 = document.getElementById('s1')!;
      document.getElementById('bare')!.style.transform = 'rotate(45deg)';
      s1.insertAdjacentHTML('beforeend', '<div id="dot" style="position:absolute;left:1180px;top:155px;width:10px;height:10px;background:#000"></div>' +
        '<div id="lbl" style="position:absolute;left:440px;top:250px;width:40px;height:30px;background:#0c0"></div>');
    });
    await dbl(p, 180, 140);
    await click(p, 460, 265);
    expect(sel(await lastSelect(p))).toMatchObject({ id: 'lbl', scope: null });
    expect(await p.evaluate(() => (window as any).SageCanvas.enterDiagram('bare'))).toBe(true);
    await click(p, 1185, 160);
    expect(sel(await lastSelect(p))).toMatchObject({ id: 'dot', scope: null });
    await p.close();
  });

  it('leaveDiagram with a part selected selects the drawing\'s object, and revalidate keeps it', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await dbl(p, 180, 140);
    expect(await p.evaluate(() => (window as any).SageCanvas.leaveDiagram())).toBe('dia>svg');
    expect(sel(await lastSelect(p))).toMatchObject({ id: 'dia', scope: null });
    await p.evaluate(() => (window as any).SageCanvas.revalidate());
    expect((await msgs(p)).some((m) => String(m.id).startsWith('dia>'))).toBe(false);
    await p.close();
  });

  it('refuses a drawing that does not show', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => { (document.querySelector('#dia svg') as SVGElement).style.opacity = '0'; });
    expect(await p.evaluate(() => (window as any).SageCanvas.enterDiagram('dia>svg'))).toBe(false);
    expect(await p.evaluate(() => (window as any).SageCanvas.scope)).toBe(null);
    await p.close();
  });

  it('a selection outside the drawing leaves the scope, and adopt on an ancestor rekeys it', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await dbl(p, 180, 140);
    await p.evaluate(() => (window as any).SageCanvas.select('rot'));
    expect(sel(await lastSelect(p))).toMatchObject({ id: 'rot', scope: null });
    const key = await p.evaluate(() => {
      const C = (window as any).SageCanvas, div = document.getElementById('dia')!;
      div.removeAttribute('id');
      div.style.background = '#eee'; // a painting wrapper, offered by address
      C.enterDiagram(C.keyOf(div.querySelector('svg')));
      C.adopt(C.keyOf(div), 'd1');
      return C.scope;
    });
    expect(key).toBe('d1>svg');
    await p.close();
  });
});

describe('an outermost positioned svg moves and resizes as a box (C2.5)', () => {
  const press = async (p: Page, x: number, y: number) => { const c = await at(p, x, y); await p.mouse.click(c.x, c.y); };

  it('posts a move and a resize for #bare under opts.diagram', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await press(p, 1250, 200);
    expect(sel((await msgs(p)).filter((m) => m.type === 'select').pop())).toMatchObject({ id: 'bare', tag: 'svg', movable: true });
    await drag(p, await at(p, 1250, 200), 40, 30, true); // Meta: no snapping
    expect((await msgs(p)).filter((m) => m.type === 'move')).toEqual([{ type: 'move', id: 'bare', left: 1240, top: 180 }]);
    expect(await style(p, 'bare')).toMatchObject({ left: '1240px', top: '180px' });
    await drag(p, await handle(p, 'se'), 20, 10, true);
    expect((await msgs(p)).filter((m) => m.type === 'resize')).toEqual([{ type: 'resize', id: 'bare', left: 1240, top: 180, width: 120, height: 110 }]);
    await p.close();
  });

  it('reports the CSS box of a rotated svg, and moves and resizes it by the pointer', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => { document.getElementById('bare')!.style.transform = 'rotate(45deg)'; });
    await press(p, 1250, 200);
    expect(sel((await msgs(p)).filter((m) => m.type === 'select').pop())).toMatchObject({ id: 'bare', width: 100, height: 100 });
    await drag(p, await at(p, 1250, 200), 40, 0, true);
    expect((await msgs(p)).filter((m) => m.type === 'move')).toEqual([{ type: 'move', id: 'bare', left: 1240, top: 150 }]);
    await drag(p, await handle(p, 'se'), 10, 10, true);
    expect((await msgs(p)).filter((m) => m.type === 'resize')).toEqual([{ type: 'resize', id: 'bare', left: 1240, top: 150, width: 110, height: 110 }]);
    await p.close();
  });

  it('divides by the scale of an ancestor: a drag moves the svg with the pointer', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'transform:scale(2);transform-origin:0 0';
      wrap.innerHTML = '<svg id="sc" viewBox="0 0 10 10" style="position:absolute;left:50px;top:300px;width:50px;height:50px"><rect width="10" height="10" fill="#c33"/></svg>';
      document.getElementById('bare')!.parentElement!.append(wrap);
    });
    await press(p, 150, 650);
    expect(sel((await msgs(p)).filter((m) => m.type === 'select').pop())).toMatchObject({ id: 'sc', movable: true, width: 50, height: 50 });
    await drag(p, await at(p, 150, 650), 40, 0, true);
    expect((await msgs(p)).filter((m) => m.type === 'move')).toEqual([{ type: 'move', id: 'sc', left: 70, top: 300 }]);
    await drag(p, await handle(p, 'se'), 10, 10, true);
    expect((await msgs(p)).filter((m) => m.type === 'resize')).toEqual([{ type: 'resize', id: 'sc', left: 70, top: 300, width: 55, height: 55 }]);
    await p.close();
  });

  it('is not movable without the option, and the wire layer stays a background', async () => {
    const p = await open(path.join(tmp, 'diagram.html'));
    await press(p, 1250, 200);
    expect(sel((await msgs(p)).filter((m) => m.type === 'select').pop())).toMatchObject({ id: 'bare', movable: false });
    await drag(p, await at(p, 1250, 200), 40, 30, true);
    expect((await msgs(p)).some((m) => m.type === 'move')).toBe(false);
    expect(await style(p, 'bare')).toMatchObject({ left: '1200px', top: '150px' });
    const q = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    expect(await q.evaluate(() => (window as any).SageCanvas.movable(document.getElementById('s1-x-wires')))).toBe(false);
    expect(await q.evaluate(() => (window as any).SageCanvas.movable(document.querySelector('#bare rect')))).toBe(false);
    await q.close();
    await p.close();
  });
});
