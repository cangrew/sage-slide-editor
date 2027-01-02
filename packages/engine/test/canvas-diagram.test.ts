// canvas.js drawing scope (C1b) on the DIAGRAM page: a scaled drawing with a g wrapper, shapes,
// text and a Bezier path, a wire layer, an outermost svg and a CSS-rotated box.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { at, hit, msgs, open, sel, tmp, useCanvasHarness } from './canvas-harness.ts';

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

describe('wires in full-stage layers (C1.5)', () => {
  const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  // the ISSTA talk, compiled once for this block (the rest of the file needs only the synthetic pages)
  beforeAll(() => {
    execFileSync(process.execPath, [path.join(REPO, 'packages/core/src/cli.ts'), 'build', path.join(REPO, 'fixtures/issta26'), '--out', path.join(tmp, 'issta')]);
  });
  /** A stage point `d` px off the midpoint of w1 (300,300 to 800,700), across the line. */
  const across = (d: number): [number, number] => { const n = Math.hypot(500, 400); return [550 - (400 / n) * d, 500 + (500 / n) * d]; };
  /** Sets w1's style, or adds markup to the wire layer, or adds a full-stage layer holding the markup. */
  const restyle = (p: Page, css: string) => p.evaluate((css) => { (document.getElementById('w1') as unknown as SVGElement).style.cssText = css; }, css);
  const inWires = (p: Page, html: string) => p.evaluate((html) => document.getElementById('s1-x-wires')!.insertAdjacentHTML('beforeend', html), html);
  const LAYER = 'style="position:absolute;inset:0;width:1920px;height:1080px;pointer-events:none"';
  const layer = (p: Page, attrs: string, html: string) => p.evaluate((h) => document.getElementById('s1')!.insertAdjacentHTML('beforeend', h), `<svg ${attrs} ${LAYER}>${html}</svg>`);

  it('a click within a few px of a wire selects it, and 20 px away misses it', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    expect(await hit(p, 550, 500)).toBe('w1');
    expect(await hit(p, ...across(3))).toBe('w1');
    expect(await hit(p, ...across(-3))).toBe('w1');
    expect(await hit(p, ...across(20))).toBeNull();
    const c = await at(p, ...across(3));
    await p.mouse.click(c.x, c.y);
    expect(sel((await msgs(p)).filter((m) => m.type === 'select').pop())).toMatchObject({ id: 'w1', tag: 'path', movable: false, editable: false, scope: null });
    await p.close();
  });

  it('an object under the pointer wins over the wire', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend',
      '<div id="card" style="position:absolute;left:500px;top:450px;width:100px;height:100px;background:#eee"></div>'));
    expect(await hit(p, 550, 500)).toBe('card');
    await p.close();
  });

  it('an undrawn wire is not hit', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await restyle(p, 'stroke-dasharray:641 1282;stroke-dashoffset:641');
    expect(await hit(p, 550, 500)).toBeNull();
    await p.close();
  });

  it('a shape that never renders (in defs) is not hit', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await inWires(p, '<defs><path id="ghost" d="M 1200 900 L 1500 900" stroke="#000" stroke-width="3"/></defs>');
    expect(await hit(p, 1350, 900)).toBeNull();
    await p.close();
  });

  it('measures the distance in stage px under a non-uniform transform', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await restyle(p, 'transform:scale(1,0.5)'); // w1 now runs from (300,150) to (800,350)
    expect(await hit(p, 550, 255)).toBe('w1');
    expect(await hit(p, 550, 275)).toBeNull();
    await p.close();
  });

  it('a non-scaling stroke width is already in screen px', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await layer(p, 'viewBox="0 0 192 108"', '<path id="w2" d="M 120 20 L 170 20" vector-effect="non-scaling-stroke" fill="none" stroke="#000" stroke-width="3"/>');
    expect(await hit(p, 1450, 204)).toBe('w2');
    expect(await hit(p, 1450, 212)).toBeNull();
    await p.close();
  });

  it('a wire drawn halfway is hit only along its drawn half', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await restyle(p, 'stroke-dasharray:641 1282;stroke-dashoffset:320');
    expect(await hit(p, 350, 340)).toBe('w1');
    expect(await hit(p, 750, 660)).toBeNull();
    await p.close();
  });

  it('a transparent fill does not count as filled', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await inWires(p, '<path id="box" d="M 1200 800 L 1600 800 L 1600 1000 L 1200 1000 Z" fill="transparent" stroke="#000" stroke-width="3"/>');
    expect(await hit(p, 1400, 900)).toBeNull();
    expect(await hit(p, 1201, 900)).toBe('box');
    await p.close();
  });

  // an inner svg counts as full-stage only when its content spans the stage, hence the empty rect
  it('a layer nested in a layer keeps its paint order', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    const line = (id: string) => `<path id="${id}" d="M 1200 950 L 1600 950" stroke="#000" stroke-width="3"/>`;
    await layer(p, 'viewBox="0 0 1920 1080"', `<svg>${line('a')}<rect width="1920" height="1080" fill="none"/></svg>${line('b')}`);
    expect(await hit(p, 1400, 950)).toBe('b');
    await p.close();
  });

  it('issta26: the midpoint of #nl1 selects it once it is drawn', async () => {
    const p = await open(path.join(tmp, 'issta/index.html'), { diagram: true });
    await p.evaluate(() => (window as any).T.seek(103)); // dfb.needs: #nl1 is not drawn yet
    expect(await hit(p, 777.5, 460)).toBeNull();
    await p.evaluate(() => (window as any).T.seek(108.5)); // the hold: every need line is drawn
    expect(await hit(p, 777.5, 460)).toBe('nl1');
    const c = await at(p, 777.5, 460);
    await p.mouse.click(c.x, c.y);
    expect((await msgs(p)).filter((m) => m.type === 'select').pop()?.id).toBe('nl1');
    await p.close();
  });
});
