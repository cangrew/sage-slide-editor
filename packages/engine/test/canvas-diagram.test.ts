// canvas.js drawing scope (C1b) on the DIAGRAM page: a scaled drawing with a g wrapper, shapes,
// text and a Bezier path, a wire layer, an outermost svg and a CSS-rotated box.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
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

describe('keyboard navigation in a drawing (C1.3b)', () => {
  const canvas = (p: Page) => p.evaluate(() => { const c = (window as any).SageCanvas; return { sel: c.sel, scope: c.scope }; });
  const press = async (p: Page, key: string) => { await p.keyboard.press(key); return canvas(p); };
  const dbl = async (p: Page, x: number, y: number) => { const c = await at(p, x, y); await p.mouse.dblclick(c.x, c.y); };

  it('Escape climbs one level, then leaves the scope with the drawing selected, then goes on up', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await dbl(p, 180, 140);
    expect(await canvas(p)).toEqual({ sel: 'dia>svg>g>rect', scope: 'dia>svg' });
    expect(await press(p, 'Escape')).toEqual({ sel: 'dia>svg>g', scope: 'dia>svg' });
    await msgs(p);
    expect(await press(p, 'Escape')).toEqual({ sel: 'dia>svg', scope: null });
    const left = (await msgs(p)).filter((m) => m.type === 'select');
    expect(left).toHaveLength(1); // one select per key press, never the object holding it first
    expect(left[0]).toMatchObject({ id: 'dia>svg', scope: null });
    expect(await press(p, 'Escape')).toEqual({ sel: 'dia', scope: null });
    expect(await press(p, 'Escape')).toEqual({ sel: null, scope: null });
    await p.close();
  });

  it('Escape with nothing selected inside the drawing leaves the scope', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    expect(await p.evaluate(() => (window as any).SageCanvas.enterDiagram('bare'))).toBe(true);
    expect(await press(p, 'Escape')).toEqual({ sel: null, scope: null });
    await p.close();
  });

  it('Enter on a drawing enters it at its first part, and Enter on a g descends into it', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => (window as any).SageCanvas.select('dia'));
    expect(await press(p, 'Enter')).toEqual({ sel: 'dia>svg>g', scope: 'dia>svg' });
    expect(await press(p, 'Enter')).toEqual({ sel: 'dia>svg>g>rect', scope: 'dia>svg' });
    expect(await press(p, 'Enter')).toEqual({ sel: 'dia>svg>g>rect', scope: 'dia>svg' }); // a leaf stays
    await p.evaluate(() => (window as any).SageCanvas.select('bare'));
    expect(await press(p, 'Enter')).toEqual({ sel: 'bare>rect', scope: 'bare' });
    await p.close();
  });

  it('Enter does not enter a drawing without the option', async () => {
    const p = await open(path.join(tmp, 'diagram.html'));
    await p.evaluate(() => (window as any).SageCanvas.select('bare'));
    expect(await press(p, 'Enter')).toEqual({ sel: 'bare', scope: null });
    await p.close();
  });

  it('Tab and Shift+Tab cycle the parts of the drawing and stay in it', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await dbl(p, 180, 140);
    const order = ['dia>svg>g>circle', 'dia>svg>text', 'dia>svg>path', 'dia>svg>g', 'dia>svg>g>rect'];
    for (const id of order) expect(await press(p, 'Tab')).toEqual({ sel: id, scope: 'dia>svg' });
    expect(await press(p, 'Shift+Tab')).toEqual({ sel: 'dia>svg>g', scope: 'dia>svg' });
    expect(await press(p, 'Shift+Tab')).toEqual({ sel: 'dia>svg>path', scope: 'dia>svg' });
    await p.close();
  });

  it('keys are ignored by the drawing while text is being edited', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => {
      document.getElementById('s1')!.insertAdjacentHTML('beforeend', '<div id="t" style="position:absolute;left:1400px;top:600px;font-size:40px">words</div>');
      const c = (window as any).SageCanvas;
      c.beginText('t', 'all');
      c.enterDiagram('dia>svg'); // a selection outside the drawing leaves it, so enter after
    });
    expect(await canvas(p)).toEqual({ sel: 't', scope: 'dia>svg' });
    expect(await press(p, 'Enter')).toEqual({ sel: 't', scope: 'dia>svg' });
    expect(await p.evaluate(() => (window as any).SageCanvas.editing)).toBe(null);
    await p.evaluate(() => { const c = (window as any).SageCanvas; c.beginText('t', 'all'); c.enterDiagram('dia>svg'); });
    expect(await press(p, 'Escape')).toEqual({ sel: 't', scope: 'dia>svg' });
    await p.close();
  });

  it('keys on a selection outside the drawing leave the scope and act on objects', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    const stray = () => p.evaluate(() => { const c = (window as any).SageCanvas; c.select('bare'); c.enterDiagram('dia>svg'); });
    await stray();
    expect(await press(p, 'Escape')).toEqual({ sel: null, scope: null });
    await stray();
    const next = await p.evaluate(() => { const c = (window as any).SageCanvas; const l = c.objects(); return c.keyOf(l[(l.indexOf(c.el('bare')) + 1) % l.length]); });
    expect(await press(p, 'Tab')).toEqual({ sel: next, scope: null });
    for (const key of ['Shift', 'ArrowRight']) {
      await stray();
      await msgs(p);
      expect(await press(p, key)).toEqual({ sel: 'bare', scope: null });
      expect((await msgs(p)).filter((m) => m.type === 'select').pop()).toMatchObject({ id: 'bare', scope: null });
    }
    await p.close();
  });

  it('Enter and Tab skip parts that never render (defs, clip paths, title, style)', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => {
      document.getElementById('bare')!.insertAdjacentHTML('afterbegin',
        '<title id="ttl">Icon</title><style id="st">.x{}</style>' +
        '<defs><clipPath id="cp"><rect width="10" height="10"/></clipPath><rect width="5" height="5" fill="red"/></defs>');
      (window as any).SageCanvas.select('bare');
    });
    expect(await press(p, 'Enter')).toEqual({ sel: 'bare>rect', scope: 'bare' });
    expect(await p.evaluate(() => { const c = (window as any).SageCanvas; return c.parts().map((n: Element) => c.keyOf(n)); })).toEqual(['bare>rect']);
    expect(await press(p, 'Tab')).toEqual({ sel: 'bare>rect', scope: 'bare' });
    await p.close();
  });

  it('Tab after the entered drawing is removed leaves the scope instead of throwing', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => (window as any).SageCanvas.enterDiagram('bare'));
    const handled = await p.evaluate(() => { document.getElementById('bare')!.remove(); return (window as any).SageCanvas.key('Tab'); });
    expect(handled).toBe(true);
    expect((await canvas(p)).scope).toBe(null);
    await p.close();
  });
});

describe('svg info in the select message (C1.4)', () => {
  const info = (p: Page, key: string) => p.evaluate((key) => (window as any).SageCanvas.info(key), key);

  it('reports kind, attrs, paint, axisAligned and textEditable for a drawing part, and nothing without the option', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    const c = await at(p, 180, 140);
    await p.mouse.dblclick(c.x, c.y);
    const rect = (await msgs(p)).filter((m) => m.type === 'select').pop();
    expect(rect?.svg).toEqual({
      kind: 'rect', attrs: { x: '0', y: '0', width: '40', height: '20', fill: '#c33' },
      paint: { fill: '#cc3333', stroke: 'none', strokeWidth: 1, dash: 'none', cap: 'butt' },
      truncated: false, axisAligned: true, textEditable: false, connector: null,
    });
    expect((await info(p, 'dia>svg>g')).svg).toMatchObject({ kind: 'g', attrs: {}, axisAligned: true });
    expect((await info(p, 'dia>svg>text')).svg).toMatchObject({ kind: 'text', textEditable: true, axisAligned: true });
    expect((await info(p, 'dia>svg>path')).svg).toMatchObject({ kind: 'path', paint: { fill: 'none', stroke: '#000000', strokeWidth: 2 } });
    expect((await info(p, 'dia>svg')).svg).toMatchObject({ kind: 'svg' });
    expect((await info(p, 'dia')).svg).toBeUndefined(); // an HTML object has no svg block
    // a rotated part, or a part inside a CSS-rotated box, is not axis-aligned; text with tspans is not editable in place
    await p.evaluate(() => {
      document.querySelector('#dia svg > text')!.setAttribute('transform', 'rotate(20 5 40)');
      document.getElementById('bare')!.style.transform = 'rotate(45deg)';
      document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend', '<text x="60" y="48" font-size="4">a<tspan>b</tspan></text>');
    });
    expect((await info(p, 'dia>svg>text')).svg).toMatchObject({ axisAligned: false, textEditable: true });
    expect((await info(p, 'bare>rect')).svg.axisAligned).toBe(false);
    expect((await info(p, 'dia>svg>text:1')).svg).toMatchObject({ kind: 'text', textEditable: false });
    await p.close();
    const q = await open(path.join(tmp, 'diagram.html'));
    expect('svg' in (await info(q, 'dia>svg>g>rect'))).toBe(false);
    await q.close();
  });

  it('reports the inherited stroke of a part that sets none itself', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend',
      '<g stroke="#0000ff" stroke-width="3" stroke-dasharray="4 2" stroke-linecap="round"><line x1="0" y1="49" x2="100" y2="49"/></g>'));
    const line = (await info(p, 'dia>svg>g:1>line')).svg;
    expect(line.attrs).toEqual({ x1: '0', y1: '49', x2: '100', y2: '49' });
    expect(line.paint).toEqual({ fill: '#000000', stroke: '#0000ff', strokeWidth: 3, dash: '4px, 2px', cap: 'round' });
    await p.close();
  });

  it('leaves out an oversized attribute and caps the count, so a long path d keeps the rest of the block', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => {
      const d = 'M0 0' + ' L1 1'.repeat(1000); // over 4096 characters
      const extra = Array.from({ length: 40 }, (_, i) => `data-a${i}="${i}"`).join(' ');
      document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend',
        `<path d="${d}" stroke="#0000ff" fill="none"/><rect ${extra} width="1" height="1"/>`);
    });
    const path1 = (await info(p, 'dia>svg>path:1')).svg;
    expect(path1).toMatchObject({ kind: 'path', attrs: { stroke: '#0000ff', fill: 'none' }, paint: { stroke: '#0000ff', fill: 'none' } });
    expect(path1.truncated).toBe(true);
    expect('d' in path1.attrs).toBe(false);
    const rect = (await info(p, 'dia>svg>rect')).svg;
    expect(Object.keys(rect.attrs)).toHaveLength(32);
    expect(rect).toMatchObject({ truncated: true, attrs: { width: '1', height: '1' } }); // geometry ranks ahead of data-*
    await p.close();
  });

  it('never sends a prototype-named attribute', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg > g > rect')!.setAttribute('__proto__', 'x'));
    const rect = (await info(p, 'dia>svg>g>rect')).svg;
    expect(Object.keys(rect.attrs)).toStrictEqual(['x', 'y', 'width', 'height', 'fill']);
    expect(rect.truncated).toBe(true);
    await p.close();
  });

  it('replaces an oversized paint string, and keeps a non-px stroke width as its CSS value', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => {
      const dash = Array.from({ length: 100 }, () => '1').join(' '); // computed: "1px, 1px, ..." over 256 characters
      document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend',
        `<circle cx="5" cy="5" r="2" stroke="#000" stroke-dasharray="${dash}"/><ellipse cx="5" cy="5" rx="2" ry="1" stroke="#000" stroke-width="10%"/>`);
    });
    const circle = (await info(p, 'dia>svg>circle')).svg;
    expect(circle.attrs['stroke-dasharray']).toHaveLength(199);
    expect(circle.paint).toMatchObject({ dash: 'other', stroke: '#000000', strokeWidth: 1 });
    expect((await info(p, 'dia>svg>ellipse')).svg.paint.strokeWidth).toBe('10%');
    await p.close();
  });
});

describe('the drawing insert context (C4.4)', () => {
  const info = (p: Page) => p.evaluate(() => (window as any).SageCanvas.diagramInfo());

  it('is null outside a drawing, and the entered drawing\'s centre is in its user units at any window size', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { width: 960, height: 540, diagram: true });
    expect(await info(p)).toBeNull();
    expect(await p.evaluate(() => (window as any).SageCanvas.enterDiagram('dia>svg'))).toBe(true);
    // a 100x50 viewBox drawn 400x200 stage px: the centre is (50, 25), a quarter unit per stage px
    expect(await info(p)).toEqual({ scope: 'dia>svg', parent: 'dia>svg', centre: { x: 50, y: 25 }, scale: 0.25 });
    await p.evaluate(() => (window as any).SageCanvas.select('dia>svg>text'));
    expect((await info(p)).parent).toBe('dia>svg'); // a part's own parent holds the insert
    await p.close();
  });

  it('a g becomes the parent, selected or holding the selected part, with the centre in its coordinates', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg > g')!.setAttribute('transform', 'translate(10 5) scale(2)'));
    await p.evaluate(() => { const C = (window as any).SageCanvas; C.enterDiagram('dia>svg'); C.select('dia>svg>g'); });
    expect(await info(p)).toEqual({ scope: 'dia>svg', parent: 'dia>svg>g', centre: { x: 20, y: 10 }, scale: 0.125 });
    await p.evaluate(() => (window as any).SageCanvas.select('dia>svg>g>rect'));
    expect((await info(p)).parent).toBe('dia>svg>g');
    await p.close();
  });

  it('select with a scope re-enters the drawing after a reload, and a refused scope selects as before', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    const m = await p.evaluate(() => (window as any).SageCanvas.select('dia>svg>g>rect', { silent: true, scope: 'dia>svg' }));
    expect(m).toMatchObject({ id: 'dia>svg>g>rect', scope: 'dia>svg' });
    expect(await msgs(p)).toEqual([]);
    expect((await info(p)).parent).toBe('dia>svg>g');
    expect(await hit(p, 380, 140)).toBe('dia>svg>g');
    // the inserted part got an id in the reloaded page: the scope still takes it
    await p.evaluate(() => document.querySelector('#dia svg > g > rect')!.setAttribute('id', 'r9'));
    expect(await p.evaluate(() => (window as any).SageCanvas.select('r9', { scope: 'dia>svg' }))).toMatchObject({ id: 'r9', scope: 'dia>svg' });
    expect(await p.evaluate(() => (window as any).SageCanvas.select('rot', { scope: 'rot' }))).toMatchObject({ id: 'rot', scope: null });
    expect(await p.evaluate(() => (window as any).SageCanvas.select(null, { scope: 'bare' }))).toEqual({ type: 'select', id: null, scope: 'bare' });
    await p.close();
  });
});

describe('the drawing insert context, edge cases (C4.4 review)', () => {
  const info = (p: Page) => p.evaluate(() => (window as any).SageCanvas.diagramInfo());

  it('a singular g falls back to the drawing, and a g under defs never holds an insert', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg > g')!.setAttribute('transform', 'scale(0)'));
    await p.evaluate(() => (window as any).SageCanvas.select('dia>svg>g>rect', { scope: 'dia>svg' }));
    expect(await info(p)).toEqual({ scope: 'dia>svg', parent: 'dia>svg', centre: { x: 50, y: 25 }, scale: 0.25 });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('afterbegin', '<defs><g><rect width="5" height="5"/></g></defs>'));
    await p.evaluate(() => (window as any).SageCanvas.select('dia>svg>defs>g>rect', { scope: 'dia>svg' }));
    expect((await info(p))?.parent).toBe('dia>svg');
    await p.close();
  });

  it('the centre is the part of the drawing on the slide', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    // the drawing overhangs the slide's left edge by half its width: 0..200 stage px show, units 50..100
    await p.evaluate(() => { document.getElementById('dia')!.style.left = '-200px'; });
    await p.evaluate(() => (window as any).SageCanvas.enterDiagram('dia>svg'));
    expect(await info(p)).toEqual({ scope: 'dia>svg', parent: 'dia>svg', centre: { x: 75, y: 25 }, scale: 0.25 });
    await p.close();
  });
});

describe('draw-to-place inside a drawing (C4.7)', () => {
  const C = (p: Page, fn: string, ...args: unknown[]) => p.evaluate(([fn, args]) => (window as any).SageCanvas[fn as string](...(args as unknown[])), [fn, args] as const);
  /** Draws with the armed tool from one stage point to another, snapping off. */
  async function draw(p: Page, from: [number, number], to: [number, number]) {
    await p.evaluate(() => { (window as any).SageCanvas.opts.snap = 0; });
    const s = await at(p, ...from), e = await at(p, ...to);
    await p.mouse.move(s.x, s.y);
    await p.mouse.down();
    await p.mouse.move(e.x, e.y, { steps: 4 });
    await p.mouse.up();
    return (await msgs(p)).filter((m) => m.type === 'place');
  }

  it('a user-unit box in a scaled svg, in the g that holds the selected part', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { width: 960, height: 540, diagram: true });
    await C(p, 'enterDiagram', 'dia>svg');
    await C(p, 'setTool', 'box');
    // 200x100 stage px from (140, 120): a quarter unit per stage px from the drawing's (100, 100)
    expect(await draw(p, [140, 120], [340, 220])).toEqual([{
      type: 'place', tool: 'box', root: 's1', box: { left: 140, top: 120, width: 200, height: 100 },
      scope: 'dia>svg', parent: 'dia>svg', user: { x: 10, y: 5, width: 50, height: 25 },
    }]);
    expect(await C(p, 'tool')).toBeNull();
    expect(await p.evaluate(() => (window as any).SageCanvas.scope)).toBe('dia>svg'); // the draw stays in the drawing
    await p.evaluate(() => document.querySelector('#dia svg > g')!.setAttribute('transform', 'translate(10 5) scale(2)'));
    await C(p, 'select', 'dia>svg>g>rect');
    await C(p, 'setTool', 'ellipse');
    const [m] = await draw(p, [140, 120], [340, 220]);
    expect(m).toMatchObject({ tool: 'ellipse', parent: 'dia>svg>g', user: { x: 0, y: 0, width: 25, height: 12.5 } });
    await p.close();
  });

  it('a box drawn in a rotated g goes in the drawing, a line keeps the g (C4.7 review)', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { width: 960, height: 540, diagram: true });
    await C(p, 'enterDiagram', 'dia>svg');
    await p.evaluate(() => document.querySelector('#dia svg > g')!.setAttribute('transform', 'rotate(45)'));
    await C(p, 'select', 'dia>svg>g>rect');
    await C(p, 'setTool', 'box');
    // an axis-aligned rect in the rotated g would not cover the drag, so the box uses the svg's units
    const [m] = await draw(p, [140, 120], [340, 220]);
    expect(m).toMatchObject({ parent: 'dia>svg', user: { x: 10, y: 5, width: 50, height: 25 } });
    await C(p, 'select', 'dia>svg>g>rect');
    await C(p, 'setTool', 'arrow');
    const [l] = await draw(p, [140, 120], [340, 220]);
    expect(l).toMatchObject({ parent: 'dia>svg>g' });
    await p.close();
  });

  it('keeps a thin drawn box non-zero in a heavily scaled g (C4.7 review)', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { width: 960, height: 540, diagram: true });
    await C(p, 'enterDiagram', 'dia>svg');
    await p.evaluate(() => document.querySelector('#dia svg > g')!.setAttribute('transform', 'scale(250)'));
    await C(p, 'select', 'dia>svg>g>rect');
    await C(p, 'setTool', 'box');
    // 200x2 stage px at a thousandth of a unit each: 0.2 by 0.002, not rounded flat to 0
    const [m] = await draw(p, [140, 120], [340, 122]);
    expect(m).toMatchObject({ parent: 'dia>svg>g', user: { x: 0.04, y: 0.02, width: 0.2, height: 0.002 } });
    await p.close();
  });

  it('user-unit line endpoints in a scaled svg, keeping the drag\'s direction', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await C(p, 'enterDiagram', 'dia>svg');
    await C(p, 'setTool', 'arrow');
    // from (340, 220) up and left to (140, 120): the head is the release, so the box runs backwards
    expect(await draw(p, [340, 220], [140, 120])).toEqual([{
      type: 'place', tool: 'arrow', root: 's1', x1: 340, y1: 220, x2: 140, y2: 120,
      scope: 'dia>svg', parent: 'dia>svg', user: { x: 60, y: 30, width: -50, height: -25 },
    }]);
    await p.close();
  });
});
