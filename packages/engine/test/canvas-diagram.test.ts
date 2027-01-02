// canvas.js drawing scope (C1b) on the DIAGRAM page: a scaled drawing with a g wrapper, shapes,
// text and a Bezier path, a wire layer, an outermost svg and a CSS-rotated box.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { at, drag, handle, hit, msgs, open, sel, tmp, useCanvasHarness } from './canvas-harness.ts';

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

describe('connector geometry (C5.1)', () => {
  // canvas.js loaded but not enabled: the geometry works without enable().
  const bare = () => open(path.join(tmp, 'diagram.html'), { enable: false });
  /** anchorPoint of the element at sel for each anchor, toward an optional stage point. */
  const points = (p: Page, sel: string, anchors: (string | null)[], toward?: { x: number; y: number }) => p.evaluate(([sel, anchors, toward]) =>
    (anchors as (string | null)[]).map((a) => (window as any).SageCanvas.wires.anchorPoint(document.querySelector(sel as string), a, toward)), [sel, anchors, toward] as const);
  const restBox = (p: Page, id: string) => p.evaluate((id) => {
    const { w, h, angle, m } = (window as any).SageCanvas.wires.restBox(document.getElementById(id));
    return { x: m.e, y: m.f, w, h, angle };
  }, id);
  const route = (p: Page, id: string) => p.evaluate((id) => (window as any).SageCanvas.wires.routeOf(document.getElementById(id)), id);
  const addWires = (p: Page, html: string) => p.evaluate((html) => document.getElementById('s1-x-wires')!.insertAdjacentHTML('beforeend', html), html);

  it('parses fractional and named anchors, and places them on the box', async () => {
    const p = await bare();
    const parse = (v: unknown) => p.evaluate((v) => (window as any).SageCanvas.wires.parseAnchor(v), v);
    expect(await parse('top-right')).toEqual({ kind: 'named', name: 'top-right', fx: 1, fy: 0 });
    expect(await parse(' 0.25, 1 ')).toEqual({ kind: 'fraction', fx: 0.25, fy: 1 });
    expect(await parse(null)).toEqual({ kind: 'auto' });
    expect(await parse('auto')).toEqual({ kind: 'auto' });
    for (const bad of ['1.5,0', 'middle', '', '0.5']) expect(await parse(bad)).toBeNull();
    // #dia: left 100, top 100, 400 x 200
    expect(await points(p, '#dia', ['top-right', '0.25,1', 'center', 'left'])).toEqual([{ x: 500, y: 100 }, { x: 200, y: 300 }, { x: 300, y: 200 }, { x: 100, y: 200 }]);
    // auto (and an invalid anchor) takes the edge facing the other end
    expect(await points(p, '#dia', ['auto', null, 'middle'], { x: 300, y: 800 })).toEqual([{ x: 300, y: 300 }, { x: 300, y: 300 }, { x: 300, y: 300 }]);
    expect(await p.evaluate(() => (window as any).SageCanvas.on)).toBe(false);
    await p.close();
  });

  it('puts named anchors of a round element on its ellipse', async () => {
    const p = await bare();
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend',
      '<div id="disc" style="position:absolute;left:1000px;top:500px;width:200px;height:100px;border-radius:50%;background:#000"></div>'));
    expect(await points(p, '#disc', ['top-right', 'right', '0,0'])).toEqual([{ x: 1170.71, y: 514.64 }, { x: 1200, y: 550 }, { x: 1000, y: 500 }]);
    expect(await points(p, '#disc', ['auto'], { x: 1100, y: 900 })).toEqual([{ x: 1100, y: 600 }]);
    expect(await points(p, '#disc', ['auto'], { x: 1400, y: 750 })).toEqual([{ x: 1160, y: 590 }]);
    // an svg circle inside the 4x drawing: centre (380, 140), radius 40
    expect(await points(p, '#dia circle', ['top-right', 'bottom'])).toEqual([{ x: 408.28, y: 111.72 }, { x: 380, y: 180 }]);
    // a pill and elliptical corners keep the box outline
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend',
      '<div id="pill" style="position:absolute;left:100px;top:900px;width:400px;height:100px;border-radius:9999px"></div>' +
      '<div id="oval" style="position:absolute;left:600px;top:900px;width:200px;height:100px;border-radius:100px / 10px"></div>'));
    expect(await points(p, '#pill', ['top-right'])).toEqual([{ x: 500, y: 900 }]);
    expect(await points(p, '#oval', ['top-right'])).toEqual([{ x: 800, y: 900 }]);
    await p.close();
  });

  it('routes a straight connector in the user units of a scaled layer, with a free end', async () => {
    const p = await bare();
    await addWires(p, '<path id="w2" data-from="dia" data-from-anchor="right" data-to="bare" data-to-anchor="left" d="M 0 0"/>' +
      '<path id="w3" data-from="dia" data-to="bare" d="M 0 0"/><path id="w4" data-from="dia" d="M 0 0 L 1000 600"/>' +
      '<path id="w5" data-from="dia" data-to="nope" d="M 0 0 L 1 1"/><path id="w7" data-from="dia" data-route="constructor"/><path id="w8" data-to="dia"/>' +
      '<path id="w9" data-from="dia" data-to="hid" d="M 0 0"/>');
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend', '<div id="hid" style="display:none"></div>'));
    expect(await route(p, 'w2')).toBe('M 500 200 L 1200 200');
    expect(await route(p, 'w3')).toBe('M 500 200 L 1200 200');
    expect(await route(p, 'w4')).toBe('M 475 300 L 1000 600');
    for (const id of ['w5', 'w7', 'w8', 'w9']) expect(await route(p, id)).toBeNull(); // a missing target, an unknown route, a free end with no d, a hidden target
    // the layer draws 960 x 540 user units over the 1920 x 1080 stage
    await p.evaluate(() => {
      document.getElementById('s1-x-wires')!.setAttribute('viewBox', '0 0 960 540');
      document.getElementById('w4')!.setAttribute('d', 'M 0 0 L 500 300');
    });
    expect(await route(p, 'w2')).toBe('M 250 100 L 600 100');
    expect(await route(p, 'w4')).toBe('M 237.5 150 L 500 300');
    expect(await p.evaluate(() => (window as any).SageCanvas.wires.toLayer(document.getElementById('w2'), { x: 1920, y: 1080 }))).toEqual({ x: 960, y: 540 });
    // a hidden layer draws nothing
    await p.evaluate(() => { document.getElementById('s1-x-wires')!.style.display = 'none'; });
    for (const id of ['w2', 'w4']) expect(await route(p, id)).toBeNull();
    await p.close();
  });

  it('keeps the rest box while an entrance runs', async () => {
    const p = await bare();
    const moved = await p.evaluate(() => {
      const el = document.getElementById('dia')!, a = el.animate([{ opacity: 0, transform: 'translate(0px,40px) scale(0.5)' }, { opacity: 1, transform: 'none' }], { duration: 1000, fill: 'both' });
      a.pause(); a.currentTime = 500;
      return el.getBoundingClientRect().width;
    });
    expect(moved).toBeLessThan(400);
    expect(await restBox(p, 'dia')).toMatchObject({ x: 100, y: 100, w: 400, h: 200, angle: 0 });
    expect(await points(p, '#dia', ['top-right'])).toEqual([{ x: 500, y: 100 }]);
    // a part inside the moving drawing, and an outermost svg under its own entrance, stay put too
    expect(await points(p, '#dia circle', ['top-right', 'bottom'])).toEqual([{ x: 408.28, y: 111.72 }, { x: 380, y: 180 }]);
    await p.evaluate(() => document.getElementById('bare')!.animate([{ transform: 'translate(30px,40px) scale(0.5)' }, { transform: 'none' }], { duration: 1000, fill: 'both' }).pause());
    expect(await points(p, '#bare', ['top-left', 'bottom-right'])).toEqual([{ x: 1200, y: 150 }, { x: 1300, y: 250 }]);
    // an entrance on the part itself
    await p.evaluate(() => { const a = document.querySelector('#dia circle')!.animate([{ transform: 'translate(0px,40px) scale(0.5)' }, { transform: 'none' }], { duration: 1000, fill: 'both' }); a.pause(); a.currentTime = 0; });
    expect(await points(p, '#dia circle', ['center'])).toEqual([{ x: 380, y: 140 }]);
    await p.close();
  });

  it('keeps static transforms under a fade, and places an off-centre svg in a turned wrapper and a padded drawing', async () => {
    const p = await bare();
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend',
      '<div id="tx" style="position:absolute;left:100px;top:600px;width:100px;height:100px;transform:translateX(200px) scale(2)"></div>' +
      '<div style="position:absolute;left:1400px;top:600px;width:200px;height:100px;rotate:90deg"><svg id="inner" viewBox="0 0 10 10" style="position:absolute;left:150px;top:0;width:50px;height:50px"></svg></div>' +
      '<div style="position:absolute;left:100px;top:400px"><svg viewBox="0 0 20 10" style="box-sizing:content-box;width:200px;height:100px;border:10px solid red;padding:5px"><rect id="bdr" width="20" height="10"/></svg></div>'));
    expect(await points(p, '#tx', ['top-left'])).toEqual([{ x: 250, y: 550 }]);
    await p.evaluate(() => document.getElementById('tx')!.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1000, fill: 'both' }).finish());
    expect(await points(p, '#tx', ['top-left'])).toEqual([{ x: 250, y: 550 }]);
    expect(await points(p, '#inner', ['top-left', 'top-right', 'bottom-left'])).toEqual([{ x: 1550, y: 700 }, { x: 1550, y: 750 }, { x: 1500, y: 700 }]);
    expect(await points(p, '#bdr', ['top-left', 'bottom-right'])).toEqual([{ x: 115, y: 415 }, { x: 315, y: 515 }]);
    await p.close();
  });

  it('rotates the anchors of a rotated box, by transform or the rotate property', async () => {
    const p = await bare();
    // #rot: left 700, top 700, 200 x 200, transform rotate(30deg) about its centre (800, 800)
    const box = await restBox(p, 'rot');
    expect(box).toMatchObject({ w: 200, h: 200 });
    expect(box.angle).toBeCloseTo(30, 3);
    expect(await points(p, '#rot', ['right', 'top-left', 'center'])).toEqual([{ x: 886.6, y: 850 }, { x: 763.4, y: 663.4 }, { x: 800, y: 800 }]);
    await p.evaluate(() => { // D's rotate key, under an entrance that animates transform
      const el = document.getElementById('rot')!;
      Object.assign(el.style, { transform: '', rotate: '90deg' });
      el.animate([{ transform: 'translate(0px,40px)' }, { transform: 'none' }], { duration: 1000, fill: 'both' }).pause();
    });
    expect(await points(p, '#rot', ['right', 'top'])).toEqual([{ x: 800, y: 900 }, { x: 900, y: 800 }]);
    // a part of a drawing turned half way round about its centre (300, 200)
    await p.evaluate(() => { document.getElementById('dia')!.style.rotate = '180deg'; });
    expect(await points(p, '#dia circle', ['center', 'bottom'])).toEqual([{ x: 220, y: 260 }, { x: 220, y: 220 }]);
    await p.close();
  });

  it('composes the rest transforms of scaled and turned ancestors', async () => {
    const p = await bare();
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend',
      '<div style="position:absolute;left:0;top:0;width:1920px;height:1080px;transform:scale(0.5);transform-origin:0 0">' +
      '<div id="cam" style="position:absolute;left:200px;top:100px;width:100px;height:100px"></div></div>' +
      '<div style="position:absolute;left:1000px;top:0;width:200px;height:200px;rotate:90deg">' +
      '<div id="kid" style="position:absolute;left:0;top:0;width:100px;height:100px"></div></div>'));
    expect(await points(p, '#cam', ['top-left', 'bottom-right'])).toEqual([{ x: 100, y: 50 }, { x: 150, y: 100 }]);
    expect(await points(p, '#kid', ['top-left', 'bottom-right'])).toEqual([{ x: 1200, y: 0 }, { x: 1100, y: 100 }]);
    expect((await restBox(p, 'kid')).angle).toBeCloseTo(90, 3);
    await p.close();
  });

  it('fills the info block of a connector path', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await addWires(p, `<path id="w6" data-to="bare" data-to-anchor="0.5,0" data-route="elbow" d="M 0 0 L 1 1"/><path id="w10" data-from="dia" data-from-anchor="${'x'.repeat(300)}"/>`);
    const info = (key: string) => p.evaluate((key) => (window as any).SageCanvas.info(key).svg.connector, key);
    expect(await info('w1')).toEqual({ from: 'dia', to: 'rot', fromAnchor: 'auto', toAnchor: 'auto', route: 'straight' });
    expect(await info('w6')).toEqual({ from: null, to: 'bare', fromAnchor: 'auto', toAnchor: '0.5,0', route: 'elbow' });
    expect(await info('dia>svg>path')).toBeNull();
    expect(await info('w10')).toMatchObject({ from: 'dia', fromAnchor: 'other' }); // within the select schema's bound
    expect(await route(p, 'w1')).toBe('M 383.33 300 L 731.79 718.15');
    await p.close();
  });
});

describe('connector end handles, attach and detach (C5.5)', () => {
  /** The DIAGRAM page with w1 (from #dia to #rot) selected and a head on each end. */
  const opened = async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => {
      document.getElementById('s1-x-wires')!.insertAdjacentHTML('beforeend',
        '<path id="w1-h" data-head-of="w1" data-head="to" d="M 0 0 L 1 1 Z"/><path id="w1-t" data-head-of="w1" data-head="from" d="M 0 0 L 1 1 Z"/>');
      (window as any).SageCanvas.select('w1');
    });
    await msgs(p);
    return p;
  };
  /** Drags the connector's end handle to a stage point. */
  const dragEnd = async (p: Page, end: string, x: number, y: number) => {
    const h = await handle(p, end), c = await at(p, x, y);
    await drag(p, h, c.x - h.x, c.y - h.y);
  };
  const attrOf = (p: Page, id: string, name: string) => p.evaluate(([id, name]) => document.getElementById(id)!.getAttribute(name), [id, name] as const);
  const headOf = (p: Page, d: string, end: string) => p.evaluate(([d, end]) => (window as any).SageCanvas.wires.headPath(d, end), [d, end] as const);

  it('B@e: a drop near an element\'s right edge attaches with the named anchor, heads and all', async () => {
    const p = await opened();
    await dragEnd(p, 'to', 1296, 203);
    const d = 'M 500 200 L 1300 200';
    expect(await msgs(p)).toEqual([{ type: 'wire', id: 'w1', end: 'to', attrs: { d, 'data-to': 'bare', 'data-to-anchor': 'right' },
      heads: [{ id: 'w1-h', d: 'M 1300 200 L 1290 205 L 1290 195 Z' }, { id: 'w1-t', d: await headOf(p, d, 'from') }] }]);
    expect([await attrOf(p, 'w1', 'd'), await attrOf(p, 'w1', 'data-to'), await attrOf(p, 'w1', 'data-to-anchor')]).toEqual([d, 'bare', 'right']);
    await p.close();
  });

  it('fractional: a drop inside an element away from its named anchors attaches at the fraction of its box', async () => {
    const p = await opened();
    await dragEnd(p, 'to', 1225, 175);
    const [m] = await msgs(p);
    expect(m).toMatchObject({ type: 'wire', id: 'w1', end: 'to', attrs: { d: 'M 500 194.59 L 1225 175', 'data-to': 'bare', 'data-to-anchor': '0.25,0.25' } });
    expect(await p.evaluate(() => (window as any).SageCanvas.wires.routeOf(document.getElementById('w1')))).toBe('M 500 194.59 L 1225 175');
    await p.close();
  });

  it('detach: a drop on empty stage frees the end where it lands', async () => {
    const p = await opened();
    await dragEnd(p, 'to', 1500, 900);
    const [m] = await msgs(p);
    expect(m).toMatchObject({ type: 'wire', id: 'w1', end: 'to', attrs: { d: 'M 471.43 300 L 1500 900', 'data-to': null, 'data-to-anchor': null } });
    expect(await attrOf(p, 'w1', 'data-to')).toBeNull();
    expect(await p.evaluate(() => (window as any).SageCanvas.wires.model(document.getElementById('w1')))).toMatchObject({ from: 'dia', to: null });
    await p.close();
  });

  it('detach: the last attached end stays attached over empty stage, and an id core would refuse counts as empty', async () => {
    const p = await opened();
    await dragEnd(p, 'to', 1500, 900);
    await msgs(p);
    await dragEnd(p, 'from', 200, 900);
    expect((await msgs(p))[0]).toMatchObject({ attrs: { 'data-from': 'dia', 'data-from-anchor': null } });
    expect(await p.evaluate(() => (window as any).SageCanvas.wires.model(document.getElementById('w1')))).toMatchObject({ from: 'dia', to: null });
    await p.evaluate(() => { document.getElementById('bare')!.id = 'a.b'; });
    await dragEnd(p, 'to', 1296, 203);
    expect((await msgs(p))[0]).toMatchObject({ attrs: { 'data-to': null } });
    await p.close();
  });

  it('head follows: the heads track the dragged end live, and a from end moves its own head', async () => {
    const p = await opened();
    const h = await handle(p, 'from'), c = await at(p, 1500, 900);
    await p.mouse.move(h.x, h.y); await p.mouse.down(); await p.mouse.move(c.x, c.y, { steps: 4 });
    const live = await attrOf(p, 'w1', 'd');
    expect(live).toMatch(/^M 1500 900 L /);
    expect([await attrOf(p, 'w1-t', 'd'), await attrOf(p, 'w1-h', 'd')]).toEqual([await headOf(p, live!, 'from'), await headOf(p, live!, 'to')]);
    const moved = await handle(p, 'from');
    expect([Math.round(moved.x), Math.round(moved.y)]).toEqual([Math.round(c.x), Math.round(c.y)]);
    await p.mouse.up();
    expect((await msgs(p))[0]).toMatchObject({ type: 'wire', id: 'w1', end: 'from', attrs: { d: live, 'data-from': null, 'data-from-anchor': null } });
    await p.close();
  });

  it('body refused: the body of a connector attached at both ends does not drag', async () => {
    const p = await opened();
    const c = await at(p, 550, 500); // on w1's drawn line
    await drag(p, c, 100, 40);
    expect(await msgs(p)).toEqual([{ type: 'refused', id: 'w1', reason: 'connector-attached' }]);
    expect(await attrOf(p, 'w1', 'd')).toBe('M 300 300 L 800 700');
    expect(await p.evaluate(() => (window as any).SageCanvas.selection())).toBe('w1');
    await dragEnd(p, 'to', 1500, 900); // one end free: a press on the body is an ordinary press again
    await msgs(p);
    const mid = await at(p, 985.71, 600);
    await drag(p, mid, 20, 0);
    expect((await msgs(p)).some((m) => m.type === 'refused')).toBe(false);
    await p.close();
  });

  it('body refused: a click on the locked body is refused only once it drags, and an object over the stroke still takes the press', async () => {
    const p = await opened();
    await p.mouse.click((await at(p, 550, 500)).x, (await at(p, 550, 500)).y);
    expect(await msgs(p)).toEqual([]);
    expect(await p.evaluate(() => (window as any).SageCanvas.selection())).toBe('w1');
    expect(await hit(p, 780, 684)).toBe('rot'); // on w1's line, under #rot
    await drag(p, await at(p, 780, 684), 40, 0);
    expect((await msgs(p)).some((m) => m.type === 'refused')).toBe(false);
    expect(await p.evaluate(() => (window as any).SageCanvas.selection())).toBe('rot');
    expect(await p.evaluate(() => document.getElementById('rot')!.style.left)).not.toBe('700px');
    await p.close();
  });

  it('attaches to the innermost object with an id under the drop', async () => {
    const p = await opened();
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend', '<div id="card" style="position:absolute;left:1400px;top:400px;width:300px;height:300px;background:#ccc">'
      + '<div id="chip" style="position:absolute;left:100px;top:100px;width:100px;height:100px;background:#c3c"></div></div>'));
    await dragEnd(p, 'to', 1550, 550);
    expect((await msgs(p))[0]).toMatchObject({ type: 'wire', attrs: { 'data-to': 'chip', 'data-to-anchor': 'center' } });
    await p.close();
  });

  it('posts at most four heads with usable ids', async () => {
    const p = await opened();
    await p.evaluate(() => document.getElementById('s1-x-wires')!.insertAdjacentHTML('beforeend',
      '<path id="a.b" data-head-of="w1" d="M 0 0 Z"/>' + [1, 2, 3, 4].map((i) => `<path id="w1-x${i}" data-head-of="w1" d="M 0 0 Z"/>`).join('')));
    await dragEnd(p, 'to', 1296, 203);
    expect(((await msgs(p))[0]?.heads as { id: string }[]).map((h) => h.id)).toEqual(['w1-h', 'w1-t', 'w1-x1', 'w1-x2']);
    await p.close();
  });
});

describe('converting a free arrow by dropping an end (C5.17a)', () => {
  const ARROW = '<svg class="x-arrow" id="arr" data-made="app" data-head="end" viewBox="0 0 424 24" style="position:absolute;left:188px;top:488px;width:424px;height:24px;overflow:visible;color:#333"><line class="shaft" x1="12" y1="12" x2="402" y2="12" stroke="currentColor" stroke-width="2"/><path class="head" d="M412 12 L402 17 L402 7 Z" fill="currentColor"/></svg>';
  const CHIP = '<div id="bugchip" style="position:absolute;left:885px;top:470px;width:150px;height:150px;background:#222"></div>';
  /** The DIAGRAM page with a free arrow (200,500 to 600,500) and #bugchip, the arrow selected. */
  const opened = async (diagram = true) => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram, build: true });
    await p.evaluate((h) => { document.getElementById('s1')!.insertAdjacentHTML('beforeend', h); (window as any).SageCanvas.select('arr'); }, ARROW + CHIP);
    await msgs(p);
    return p;
  };
  /** Drags an end handle to a stage point with smart guides off. */
  const dropEnd = async (p: Page, end: string, x: number, y: number) => {
    const h = await handle(p, end), c = await at(p, x, y);
    await drag(p, h, c.x - h.x, c.y - h.y, true);
  };

  it('a release over #bugchip posts convert with the anchor there', async () => {
    const p = await opened();
    await dropEnd(p, 'to', 885, 545);
    expect(await msgs(p)).toEqual([{ type: 'convert', id: 'arr', end: 'head', target: 'bugchip', anchor: 'left' }]);
    await dropEnd(p, 'from', 922.5, 507.5);
    expect(await msgs(p)).toEqual([{ type: 'convert', id: 'arr', end: 'tail', target: 'bugchip', anchor: '0.25,0.25' }]);
    await p.close();
  });

  it('a release on empty stage still posts arrow', async () => {
    const p = await opened();
    await dropEnd(p, 'to', 700, 950);
    expect(await msgs(p)).toEqual([{ type: 'arrow', id: 'arr', from: { x: 200, y: 500 }, to: { x: 700, y: 950 } }]);
    await p.close();
  });

  it('no extra handles are drawn on x-arrow', async () => {
    const p = await opened();
    const counts = await p.evaluate(() => {
      const o = document.querySelector('.sage-canvas-overlay')!, shown = (q: string) => Array.from(o.querySelectorAll<HTMLElement>(q)).filter((n) => n.style.display !== 'none').length;
      return { ends: o.querySelectorAll('.sc-end[data-end]').length, shownEnds: shown('.sc-end'), box: shown('.sc-h') };
    });
    expect(counts).toEqual({ ends: 2, shownEnds: 2, box: 0 });
    await p.close();
  });

  it('a release over a target under the arrow\'s own box posts convert', async () => {
    const p = await opened();
    await p.evaluate(() => { const c = document.getElementById('bugchip')!; c.style.cssText = 'position:absolute;left:450px;top:420px;width:100px;height:160px;background:#222'; c.after(document.getElementById('arr')!); });
    await dropEnd(p, 'to', 500, 500);
    expect(await msgs(p)).toEqual([expect.objectContaining({ type: 'convert', id: 'arr', end: 'head', target: 'bugchip' })]);
    await dropEnd(p, 'to', 500, 492);
    expect(await msgs(p)).toEqual([expect.objectContaining({ type: 'convert', id: 'arr', end: 'head', target: 'bugchip' })]);
    await p.close();
  });

  it('a release on the arrow\'s own container still posts arrow', async () => {
    const p = await opened();
    await p.evaluate(() => {
      const card = document.createElement('div'), arr = document.getElementById('arr')!;
      card.id = 'card'; card.style.cssText = 'position:absolute;left:100px;top:300px;width:1200px;height:700px;background:#eee';
      document.getElementById('s1')!.append(card); card.append(arr);
      arr.style.left = '88px'; arr.style.top = '188px';
    });
    await dropEnd(p, 'to', 900, 900);
    expect(await msgs(p)).toEqual([expect.objectContaining({ type: 'arrow', id: 'arr' })]);
    await p.close();
  });

  it('without opts.diagram only arrow is posted', async () => {
    const p = await opened(false);
    await dropEnd(p, 'to', 885, 545);
    expect(await msgs(p)).toEqual([{ type: 'arrow', id: 'arr', from: { x: 200, y: 500 }, to: { x: 885, y: 545 } }]);
    await p.close();
  });
});

describe('connector tool mode (C5.8)', () => {
  const C = (p: Page, fn: string, ...args: unknown[]) => p.evaluate(([fn, args]) => (window as any).SageCanvas[fn as string](...(args as unknown[])), [fn, args] as const);
  /** Arms the connect tool, presses at stage point a and drags to b holding `keys`; returns the HUD text, the hover and its outline rect before release. */
  async function press(p: Page, a: [number, number], b: [number, number], keys: string[] = []) {
    await C(p, 'setTool', 'connect');
    const s = await at(p, ...a), e = await at(p, ...b);
    for (const k of keys) await p.keyboard.down(k);
    await p.mouse.move(s.x, s.y);
    await p.mouse.down();
    await p.mouse.move((s.x + e.x) / 2, (s.y + e.y) / 2, { steps: 3 });
    await p.mouse.move(e.x, e.y, { steps: 3 });
    return p.evaluate(() => {
      const o = document.querySelector('.sage-canvas-overlay')!, hv = o.querySelector<HTMLElement>('.sc-hover')!.style;
      const outline = hv.display === 'block' ? [hv.left, hv.top, hv.width, hv.height].join(' ') : null;
      return { hud: o.querySelector('.sc-hud')!.textContent, hover: (window as any).SageCanvas.hover, outline };
    });
  }
  async function release(p: Page, keys: string[] = []) {
    await p.mouse.up();
    for (const k of keys) await p.keyboard.up(k);
  }
  /** The synthetic page (#a at 100,100 200x100; #b at 600,400 300x200) with snapping off. */
  const page = async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.evaluate(() => { (window as any).SageCanvas.opts.snap = 0; });
    return p;
  };

  it('posts connect from A to B with auto anchors facing each other and a head at B', async () => {
    const p = await page();
    expect(await press(p, [200, 150], [750, 500])).toMatchObject({ hover: 'b', outline: '600px 400px 300px 200px' }); // the band's target is outlined
    await release(p);
    expect(await msgs(p)).toEqual([{ type: 'connect', root: 's1', from: 'a', to: 'b', anchors: { from: 'auto', to: 'auto' },
      d: 'M 278.57 200 L 600 404.55', heads: ['to'] }]);
    expect(await C(p, 'tool')).toBeNull();
    await press(p, [150, 120], [250, 180]); // both ends on #a
    await release(p);
    expect(await msgs(p)).toEqual([{ type: 'refused', id: 'a', reason: 'same-target' }]);
    await p.close();
  });

  it('posts connect with one free end at the pointer', async () => {
    const p = await page();
    await press(p, [200, 150], [1500, 900]);
    await release(p);
    expect(await msgs(p)).toEqual([{ type: 'connect', root: 's1', from: 'a', anchors: { from: 'auto' }, d: 'M 286.67 200 L 1500 900', heads: ['to'] }]);
    await press(p, [1500, 200], [750, 500]);
    await release(p);
    expect(await msgs(p)).toEqual([{ type: 'connect', root: 's1', to: 'b', anchors: { to: 'auto' }, d: 'M 1500 200 L 900 440', heads: ['to'] }]);
    await p.close();
  });

  it('posts the arrow tool place when both ends are free', async () => {
    const p = await page();
    await press(p, [1500, 200], [1200, 300]);
    await release(p);
    expect(await msgs(p)).toEqual([{ type: 'place', tool: 'arrow', root: 's1', x1: 1500, y1: 200, x2: 1200, y2: 300 }]);
    await p.close();
  });

  it('keeps the free head on the shared 15 degree step with Shift', async () => {
    const p = await page();
    expect((await press(p, [200, 150], [1300, 420], ['Shift'])).hud).toBe('L 1133   15°');
    await release(p, ['Shift']);
    const [m] = await msgs(p);
    expect(m).toMatchObject({ type: 'connect', from: 'a' });
    const [x, y] = String(m!.d).split(' ').slice(-2).map(Number);
    expect(Math.atan2(y! - 150, x! - 200) * 180 / Math.PI).toBeCloseTo(15, 1);
    await p.close();
  });

  it('attaches the Shift-stepped head to the element it lands on, not the one under the cursor', async () => {
    const p = await page();
    expect(await press(p, [200, 150], [590, 600], ['Shift'])).toMatchObject({ hover: 'b' }); // the head steps to 45 degrees, inside #b
    await release(p, ['Shift']);
    expect(await msgs(p)).toMatchObject([{ type: 'connect', from: 'a', to: 'b' }]);
    await p.close();
  });

  it('refuses an end on an id the host cannot take', async () => {
    const p = await page();
    await p.evaluate(() => { document.getElementById('b')!.id = 'b c'; });
    await press(p, [200, 150], [750, 500]);
    await release(p);
    expect(await msgs(p)).toEqual([{ type: 'refused', id: 'b c', reason: 'bad-id' }]);
    await p.close();
  });

  it('cancels on Escape mid-drag and posts nothing but the disarm', async () => {
    const p = await page();
    await press(p, [200, 150], [750, 500]);
    await p.keyboard.press('Escape');
    await release(p);
    expect(await msgs(p)).toEqual([{ type: 'tool', tool: null }]);
    expect(await C(p, 'tool')).toBeNull();
    expect(await p.evaluate(() => (window as any).SageCanvas.hover)).toBeNull();
    await p.close();
  });
});

describe('connector routes, gap and heads (C5.14)', () => {
  const bare = () => open(path.join(tmp, 'diagram.html'), { enable: false });
  const route = (p: Page, id: string) => p.evaluate((id) => (window as any).SageCanvas.wires.routeOf(document.getElementById(id)), id);
  const addWires = (p: Page, html: string) => p.evaluate((html) => document.getElementById('s1-x-wires')!.insertAdjacentHTML('beforeend', html), html);
  /** A page with #lo (left 400, top 900) and #hi (left 900, top 500), both 100 x 100, near #dia (left 100, top 100, 400 x 200); #bare is 1200, 150, 100 x 100. */
  const page = async () => {
    const p = await bare();
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend', '<div id="lo" style="position:absolute;left:400px;top:900px;width:100px;height:100px"></div><div id="hi" style="position:absolute;left:900px;top:500px;width:100px;height:100px"></div>'));
    return p;
  };
  const wire = (id: string, route: string, from: string, to: string, extra = '') =>
    `<path id="${id}" data-route="${route}" data-from="dia" data-from-anchor="${from}" data-to="${to.split(':')[0]}" data-to-anchor="${to.split(':')[1]}" ${extra} d="M 0 0"/>`;

  it('draws elbow and curve routes leaving each anchor along its edge normal', async () => {
    const p = await page();
    await addWires(p, wire('e1', 'elbow', 'right', 'hi:top') + wire('e2', 'elbow', 'bottom', 'lo:top') + wire('e3', 'elbow', 'right', 'bare:left') +
      wire('e4', 'elbow', 'bottom', 'hi:left') + wire('e5', 'elbow', 'center', 'lo:center') +
      wire('c1', 'curve', 'right', 'hi:top') + wire('c2', 'curve', 'bottom', 'lo:top'));
    expect(await route(p, 'e1')).toBe('M 500 200 L 950 200 L 950 500'); // mixed axes: one corner
    expect(await route(p, 'e2')).toBe('M 300 300 L 300 600 L 450 600 L 450 900');
    expect(await route(p, 'e3')).toBe('M 500 200 L 1200 200'); // aligned ends need no bend
    expect(await route(p, 'e4')).toBe('M 300 300 L 300 550 L 900 550');
    expect(await route(p, 'e5')).toBe('M 300 200 L 300 575 L 450 575 L 450 950'); // centres take the dominant axis
    expect(await route(p, 'c1')).toBe('M 500 200 C 725 200 950 350 950 500');
    expect(await route(p, 'c2')).toBe('M 300 300 C 300 600 450 600 450 900');
    await p.close();
  });

  it('takes each leg axis from the anchor edge as turned on the stage', async () => {
    const p = await page();
    await p.evaluate(() => {
      document.getElementById('rot')!.style.transform = 'rotate(90deg)'; // its right edge now faces down
      document.getElementById('s1')!.insertAdjacentHTML('beforeend', '<div id="q1" style="position:absolute;left:1200px;top:700px;width:100px;height:100px"></div>');
    });
    const rot = (id: string, r: string) => `<path id="${id}" data-route="${r}" data-from="rot" data-from-anchor="right" data-to="q1" data-to-anchor="left" d="M 0 0"/>`;
    await addWires(p, rot('r1', 'elbow') + rot('r2', 'curve'));
    expect(await route(p, 'r1')).toBe('M 800 900 L 800 750 L 1200 750');
    expect(await route(p, 'r2')).toBe('M 800 900 C 800 825 1000 750 1200 750');
    await p.close();
  });

  it('pulls attached ends back by data-gap in the layer units, never a free end', async () => {
    const p = await page();
    await addWires(p, wire('g1', 'straight', 'right', 'bare:left', 'data-gap="10"') + wire('g2', 'elbow', 'right', 'hi:top', 'data-gap="10"') +
      wire('g3', 'curve', 'right', 'hi:top', 'data-gap="10"') + wire('g4', 'straight', 'right', 'bare:left', 'data-gap="1000"') +
      wire('g5', 'straight', 'right', 'bare:left', 'data-gap="-5"') + wire('g6', 'straight', 'right', 'bare:left', 'data-gap="abc"') +
      '<path id="g7" data-from="dia" data-gap="10" d="M 0 0 L 1000 600"/>');
    expect(await route(p, 'g1')).toBe('M 510 200 L 1190 200');
    expect(await route(p, 'g2')).toBe('M 510 200 L 950 200 L 950 490');
    expect(await route(p, 'g3')).toBe('M 510 200 C 735 200 950 340 950 490');
    expect(await route(p, 'g4')).toBe('M 850 200 L 850 200'); // at most half the end's first leg
    for (const id of ['g5', 'g6']) expect(await route(p, id)).toBe('M 500 200 L 1200 200');
    expect(await route(p, 'g7')).toBe('M 483.68 304.96 L 1000 600');
    await addWires(p, wire('g8', 'straight', 'right', 'bare:left', 'data-gap="0x10"') + wire('g9', 'straight', 'right', 'bare:left', 'data-gap=" 0b11 "') +
      wire('g10', 'straight', 'right', 'bare:left', 'data-gap="1e1"'));
    for (const id of ['g8', 'g9']) expect(await route(p, id)).toBe('M 500 200 L 1200 200'); // decimal only
    expect(await route(p, 'g10')).toBe('M 510 200 L 1190 200');
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend', '<div id="q2" style="position:absolute;left:100px;top:400px;width:100px;height:100px"></div><div id="q3" style="position:absolute;left:600px;top:400px;width:100px;height:100px"></div><div id="q4" style="position:absolute;left:600px;top:600px;width:100px;height:100px"></div>'));
    const pair = (id: string, from: string, fa: string, to: string, ta: string) =>
      `<path id="${id}" data-route="curve" data-from="${from}" data-from-anchor="${fa}" data-to="${to}" data-to-anchor="${ta}" data-gap="10" d="M 0 0"/>`;
    await addWires(p, pair('g11', 'q2', 'top', 'q3', 'top') + pair('g12', 'q3', 'right', 'q4', 'right'));
    expect(await route(p, 'g11')).toBe('M 160 400 C 160 400 640 400 640 400'); // a control on its end: pulled toward the next point
    expect(await route(p, 'g12')).toBe('M 700 460 C 700 460 700 640 700 640');
    await p.evaluate(() => document.getElementById('s1-x-wires')!.setAttribute('viewBox', '0 0 960 540'));
    expect(await route(p, 'g1')).toBe('M 260 100 L 590 100');
    await p.close();
  });

  it('points a head path outward along the end of the route', async () => {
    const p = await bare();
    const head = (d: string, end?: string, size?: number) => p.evaluate(([d, end, size]) => (window as any).SageCanvas.wires.headPath(d, end, size), [d, end, size] as const);
    expect(await head('M 500 200 L 1200 200')).toBe('M 1200 200 L 1190 205 L 1190 195 Z');
    expect(await head('M 500 200 L 1200 200', 'from')).toBe('M 500 200 L 510 195 L 510 205 Z');
    expect(await head('M 300 300 L 300 600 L 450 600 L 450 900', 'to')).toBe('M 450 900 L 445 890 L 455 890 Z');
    expect(await head('M 300 300 C 300 600 450 600 450 900', 'from')).toBe('M 300 300 L 305 310 L 295 310 Z');
    expect(await head('M 500 200 L 950 200 L 950 500')).toBe('M 950 500 L 945 490 L 955 490 Z'); // e1 enters hi's top downward
    expect(await head('M 500 200 C 725 200 950 350 950 500')).toBe('M 950 500 L 945 490 L 955 490 Z');
    expect(await head('M 0 0 L 30 40', 'to', 20)).toBe('M 30 40 L 10 30 L 26 18 Z');
    expect(await head('M 0 0 C 0 10 20 0 20 0')).toBe('M 20 0 L 13.29 8.94 L 8.82 0 Z'); // c2 on the tip: the tangent comes from c1
    for (const d of ['M 5 5', 'M 5 5 L 5 5', '']) expect(await head(d)).toBeNull();
    const fails = (d: string, size?: unknown) => p.evaluate(([d, size]) => { try { (window as any).SageCanvas.wires.headPath(d, 'to', size); return null; } catch (e) { return String(e); } }, [d, size] as const);
    for (const size of [Number.NaN, -10, 0, '10']) expect(await fails('M 0 0 L 10 0', size)).toMatch(/size must be a positive number/);
    for (const d of ['M 0 0 H 100', 'M 0 0 l 10 0', 'M 0 0 A 5 5 0 0 1 10 0']) expect(await fails(d)).toMatch(/only absolute M, L and C/);
    await p.close();
  });
});

describe('dragging and nudging attribute-positioned parts (C2.3)', () => {
  const svgMsgs = async (p: Page) => (await msgs(p)).filter((m) => m.type === 'svg');
  /** Enters the drawing at a stage point (selecting the part there) and drops the select messages. */
  const enter = async (p: Page, x: number, y: number) => { const c = await at(p, x, y); await p.mouse.dblclick(c.x, c.y); await msgs(p); return c; };
  const attr = (p: Page, q: string, name: string) => p.evaluate(([q, name]) => document.querySelector(q)!.getAttribute(name), [q, name] as const);

  it('moves a rect by its x and y through the viewBox scale, with one svg message', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    const c = await enter(p, 180, 140);
    await drag(p, c, 40, 20, true); // the viewBox scales by 4: 10 and 5 user units
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>g>rect', attrs: { x: 10, y: 5 } }]);
    expect([await attr(p, '#dia rect', 'x'), await attr(p, '#dia rect', 'y')]).toEqual(['10', '5']);
    expect(await p.evaluate(() => (window as any).SageCanvas.svgMoveAttrs(document.querySelector('#dia rect'), -40, 0))).toEqual({ x: 0 });
    await p.close();
  });

  it('moves a rotated circle along the screen through its inverse CTM', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia circle')!.setAttribute('transform', 'rotate(90 70 10)'));
    const c = await enter(p, 380, 140);
    await drag(p, c, 40, 0, true); // screen right is the rotated circle's -y
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>g>circle', attrs: { cy: 0 } }]);
    await p.close();
  });

  it('keeps a Shift drag to one axis, leaving the other out and the moved one at its precision', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => { const r = document.querySelector('#dia rect')!; r.setAttribute('x', '0.123'); r.setAttribute('y', '5.125'); });
    const c = await enter(p, 180, 140);
    await p.keyboard.down('Shift');
    await drag(p, c, 40, 8, true);
    await p.keyboard.up('Shift');
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>g>rect', attrs: { x: 10.123 } }]);
    expect(await attr(p, '#dia rect', 'y')).toBe('5.125');
    await p.close();
  });

  it('nudges a line by both its ends, settling in one svg message', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend', '<line x1="10" y1="30" x2="30" y2="30" stroke="#000" stroke-width="4"/>'));
    await enter(p, 160, 220);
    for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowRight');
    await p.keyboard.press('Shift+ArrowDown');
    await p.waitForFunction(() => !(window as any).SageCanvas.nudge);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>line', attrs: { x1: 11, y1: 32.5, x2: 31, y2: 32.5 } }]);
    await p.close();
  });

  it('does not move a part whose position has units', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => {
      document.querySelector('#dia circle')!.setAttribute('cx', '70%');
      document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend', '<text id="placed" x="60" y="48">a<tspan x="70">b</tspan></text>' +
        '<path id="pp" d="M0 0H50"/><text id="tp" x="0" y="0"><textPath href="#pp">c</textPath></text><rect id="css" x="5" y="5" width="9" height="9" style="x: 50px"/>');
    });
    const movable = (q: string) => p.evaluate((q) => (window as any).SageCanvas.svgMovable(document.querySelector(q)), q);
    expect([await movable('#dia rect'), await movable('#dia text'), await movable('#dia circle'), await movable('#placed'), await movable('#tp'), await movable('#css')])
      .toEqual([true, true, false, false, false, false]);
    await p.close();
  });

  it('resolves a stage px in small user units, and a drag that can no longer move puts the part back', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    const moveAttrs = (dx: number) => p.evaluate((dx) => (window as any).SageCanvas.svgMoveAttrs(document.querySelector('#dia rect'), dx, 0), dx);
    await p.evaluate(() => document.querySelector('#dia rect')!.setAttribute('transform', 'scale(100)'));
    expect([await moveAttrs(1), await moveAttrs(3)]).toEqual([{ x: 0.0025 }, { x: 0.0075 }]);
    await p.evaluate(() => document.querySelector('#dia rect')!.removeAttribute('transform'));
    const c = await enter(p, 180, 140);
    await p.mouse.move(c.x, c.y); await p.mouse.down(); await p.mouse.move(c.x + 20, c.y, { steps: 3 });
    await p.evaluate(() => document.querySelector('#dia rect')!.setAttribute('transform', 'scale(0)'));
    await p.mouse.move(c.x + 40, c.y, { steps: 3 }); await p.mouse.up();
    expect([await attr(p, '#dia rect', 'x'), await svgMsgs(p)]).toEqual(['0', []]);
    await p.close();
  });

  it('moves a path by one merged translate, and a polyline, a polygon or a g by its transform', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    const c = await enter(p, 382, 235);
    await drag(p, c, 40, 20, true);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { transform: 'translate(10 5)' } }]);
    expect(await attr(p, '#dia svg > path', 'transform')).toBe('translate(10 5)');
    expect(await p.evaluate(() => (window as any).SageCanvas.svgMoveAttrs(document.querySelector('#dia svg > path'), 8, -4))).toEqual({ transform: 'translate(12 4)' });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend', '<polyline points="0 0 5 5"/><polygon points="0 0 5 5 0 5"/>'));
    const movable = (q: string) => p.evaluate((q) => (window as any).SageCanvas.svgMovable(document.querySelector(q)), q);
    expect([await movable('#dia polyline'), await movable('#dia polygon'), await movable('#dia g')]).toEqual([true, true, true]);
    await p.evaluate(() => (document.querySelector('#dia g') as SVGElement).style.transform = 'scale(2)');
    expect(await movable('#dia g')).toBe(false);
    await p.close();
  });

  it('leaves a path whose transform a film animation drives unmoved, with no svg message', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg > path')!.animate([{ transform: 'translateX(0px)' }, { transform: 'translateX(0px)' }], { duration: 1000, fill: 'both' }).pause());
    expect(await p.evaluate(() => (window as any).SageCanvas.svgMovable(document.querySelector('#dia svg > path')))).toBe(false);
    const c = await enter(p, 382, 235);
    await drag(p, c, 40, 20, true);
    expect([await attr(p, '#dia svg > path', 'transform'), await svgMsgs(p)]).toEqual([null, []]);
    await p.close();
  });

  it('writes matrix() when the merged transform is more than a translate, and a cancelled move restores none', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    const moveAttrs = (t: string, dx: number) => p.evaluate(([t, dx]) => {
      const el = document.querySelector('#dia svg > path')!; el.setAttribute('transform', t as string);
      return (window as any).SageCanvas.svgMoveAttrs(el, dx, 0);
    }, [t, dx] as const);
    await enter(p, 382, 235);
    expect(await moveAttrs('scale(2) translate(5 0)', 40)).toEqual({ transform: 'matrix(2 0 0 2 20 0)' });
    await p.evaluate(() => document.querySelector('#dia svg > path')!.setAttribute('transform', 'rotate(90 50 45)'));
    for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowRight');
    await p.waitForFunction(() => !(window as any).SageCanvas.nudge);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { transform: 'matrix(0 1 -1 0 96 -5)' } }]);
    await p.evaluate(() => { (window as any).SageCanvas.applySvgAttrs(document.querySelector('#dia svg > path'), {}, { transform: null }); });
    expect(await attr(p, '#dia svg > path', 'transform')).toBeNull();
    await p.close();
  });

  it('leaves a path unmoved when a stylesheet rule or an animateTransform decides its transform', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend',
      '<style>.moved{transform:translate(7px,0)}</style><path id="ss" class="moved" d="M0 0H50" stroke="#000"/>' +
      '<path id="smil" d="M0 0H50"><animateTransform attributeName="transform" type="translate" from="0 0" to="40 0" dur="10s" fill="freeze"/></path>'));
    const moveAttrs = (q: string) => p.evaluate((q) => (window as any).SageCanvas.svgMoveAttrs(document.querySelector(q), 10, 0), q);
    expect([await moveAttrs('#ss'), await moveAttrs('#smil')]).toEqual([null, null]);
    await p.close();
  });

  it('keeps the digits of a large fractional translate it merges into', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    expect(await p.evaluate(() => (window as any).SageCanvas.svgTranslate('translate(12345.67 3)', 1, 0))).toEqual({ transform: 'translate(12346.67 3)' });
    expect(await p.evaluate(() => (window as any).SageCanvas.svgTranslate(' translate( 12345.67 ) ', 0, 2))).toEqual({ transform: 'translate(12345.67 2)' });
    await p.close();
  });

  it('asks for a reload when the moved part has an inline dash, as nl1 has after B.draw', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend',
      '<path id="nl1" d="M 60 48 L 90 48" stroke="#000" stroke-width="2" style="stroke-dasharray: 30; stroke-dashoffset: 0"/>'));
    await enter(p, 400, 292);
    for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowRight');
    await p.waitForFunction(() => !(window as any).SageCanvas.nudge);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'nl1', attrs: { transform: 'translate(1 0)' }, reload: true }]);
    await p.close();
  });
});

describe('resize handles for rect, image, ellipse and circle (C2.4)', () => {
  const svgMsgs = async (p: Page) => (await msgs(p)).filter((m) => m.type === 'svg');
  const enter = async (p: Page, x: number, y: number) => { const c = await at(p, x, y); await p.mouse.dblclick(c.x, c.y); await msgs(p); };
  const shown = (p: Page) => p.evaluate(() => Array.from(document.querySelectorAll('.sage-canvas-overlay .sc-h'))
    .filter((h) => (h as HTMLElement).style.display !== 'none').map((h) => (h as HTMLElement).dataset.h));
  /** Drags handle h by (dx, dy) stage px (the viewport is the stage's size), snapping off, holding `keys`. */
  const pull = async (p: Page, h: string, dx: number, dy: number, keys: string[] = []) => {
    for (const k of keys) await p.keyboard.down(k);
    await drag(p, await handle(p, h), dx, dy, true);
    for (const k of keys) await p.keyboard.up(k);
  };

  it('the se handle sizes a rect by its width and height; Shift keeps the aspect, Alt keeps the centre', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await enter(p, 180, 140);
    expect(await shown(p)).toEqual(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);
    await pull(p, 'se', 40, 20); // the viewBox scales by 4
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>g>rect', attrs: { width: 50, height: 25 } }]);
    await p.evaluate(() => { const r = document.querySelector('#dia rect')!; r.setAttribute('width', '40'); r.setAttribute('height', '20'); (window as any).SageCanvas.update(); });
    await pull(p, 'se', 40, 0, ['Shift']);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>g>rect', attrs: { width: 50, height: 25 } }]);
    await p.evaluate(() => { const r = document.querySelector('#dia rect')!; r.setAttribute('width', '40'); r.setAttribute('height', '20'); (window as any).SageCanvas.update(); });
    await pull(p, 'nw', -40, 0, ['Alt']);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>g>rect', attrs: { x: -10, width: 60 } }]);
    await p.close();
  });

  it('the se handle leaves a fractional x alone and keeps the source precision of what it moves', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => { const r = document.querySelector('#dia rect')!; r.setAttribute('x', '10.1234'); r.setAttribute('width', '40.00007'); });
    await enter(p, 180, 140);
    await pull(p, 'se', 40, 20);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>g>rect', attrs: { width: 50.00007, height: 25 } }]);
    await p.close();
  });

  it('a circle keeps to its corners and resizes by r; an ellipse edge changes one radius', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend', '<ellipse cx="50" cy="30" rx="10" ry="5" fill="#0c0"/>'));
    await enter(p, 380, 140);
    expect(await shown(p)).toEqual(['nw', 'ne', 'se', 'sw']);
    await pull(p, 'se', 40, 10); // the further edge sets the size
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>g>circle', attrs: { cx: 75, cy: 15, r: 15 } }]);
    await p.evaluate(() => { const c = document.querySelector('#dia circle')!; c.setAttribute('cx', '70'); c.setAttribute('cy', '10'); c.setAttribute('r', '10'); (window as any).SageCanvas.update(); });
    await pull(p, 'se', 40, 40, ['Alt']);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>g>circle', attrs: { r: 20 } }]);
    await p.evaluate(() => (window as any).SageCanvas.select('dia>svg>ellipse'));
    await msgs(p);
    await pull(p, 'e', 20, 0);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>ellipse', attrs: { cx: 52.5, rx: 12.5 } }]);
    await p.close();
  });

  it('an edge drag on a fractional box writes only the edge it moves, and Alt keeps a fractional centre', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await enter(p, 180, 140);
    const set = (sel: string, a: Record<string, string>) => p.evaluate(([s, a]) => {
      const el = document.querySelector(s as string)!;
      for (const [n, v] of Object.entries(a as Record<string, string>)) el.setAttribute(n, v);
      (window as any).SageCanvas.update();
    }, [sel, a] as const);
    await set('#dia rect', { y: '10.1', height: '10.1' });
    await pull(p, 'e', 40, 0);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>g>rect', attrs: { width: 50 } }]);
    await p.evaluate(() => (window as any).SageCanvas.select('dia>svg>g>circle'));
    await msgs(p);
    await set('#dia circle', { cx: '70.1', cy: '10.1', r: '10.05' });
    await pull(p, 'se', 12, 12, ['Alt']);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>g>circle', attrs: { r: 13.05 } }]);
    await p.close();
  });

  it('sizes a rect that leaves x and y out', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await enter(p, 180, 140);
    await p.evaluate(() => { const r = document.querySelector('#dia rect')!; r.removeAttribute('x'); r.removeAttribute('y'); (window as any).SageCanvas.update(); });
    expect(await shown(p)).toHaveLength(8);
    await pull(p, 'se', 40, 20);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>g>rect', attrs: { width: 50, height: 25 } }]);
    await p.close();
  });

  it('shows no handles on a part whose CSS width overrides its attribute', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia rect')!.setAttribute('style', 'width:20px'));
    await enter(p, 180, 140);
    expect(await p.evaluate(() => (window as any).SageCanvas.sel)).toBe('dia>svg>g>rect');
    expect(await shown(p)).toEqual([]);
    await p.close();
  });

  it('shows no handles on a rotated part or a part sized with units', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => {
      document.querySelector('#dia rect')!.setAttribute('transform', 'rotate(20 20 10)');
      document.querySelector('#dia circle')!.setAttribute('r', '10%');
    });
    await enter(p, 180, 140);
    expect(await p.evaluate(() => (window as any).SageCanvas.sel)).toBe('dia>svg>g>rect');
    expect(await shown(p)).toEqual([]);
    await p.evaluate(() => (window as any).SageCanvas.select('dia>svg>g>circle'));
    expect(await shown(p)).toEqual([]);
    await p.close();
  });
});

describe('line endpoint handles and path/g scale (C2.9)', () => {
  const svgMsgs = async (p: Page) => (await msgs(p)).filter((m) => m.type === 'svg');
  const enter = async (p: Page, x: number, y: number) => { const c = await at(p, x, y); await p.mouse.dblclick(c.x, c.y); await msgs(p); };
  const shown = (p: Page, q: string) => p.evaluate((q) => Array.from(document.querySelectorAll(`.sage-canvas-overlay ${q}`))
    .filter((h) => (h as HTMLElement).style.display !== 'none').map((h) => (h as HTMLElement).dataset.h), q);
  const end = (p: Page, h: string) => p.evaluate((h) => {
    const r = document.querySelector(`.sage-canvas-overlay .sc-end[data-h="${h}"]`)!.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, h);
  const pull = async (p: Page, from: { x: number; y: number }, dx: number, dy: number, keys: string[] = []) => {
    for (const k of keys) await p.keyboard.down(k);
    await drag(p, from, dx, dy, true);
    for (const k of keys) await p.keyboard.up(k);
  };
  const attr = (p: Page, q: string, name: string) => p.evaluate(([q, name]) => document.querySelector(q)!.getAttribute(name), [q, name] as const);
  const box = (p: Page, q: string) => p.evaluate((q) => { const b = document.querySelector(q)!.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map((v) => Math.round(v * 100) / 100); }, q);

  it('a line shows two end handles and no box handles, and an endpoint drag writes only that end', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend', '<line x1="10" y1="30" x2="30" y2="30" stroke="#000" stroke-width="4"/>'));
    await enter(p, 160, 220);
    expect([await shown(p, '.sc-h'), await shown(p, '.sc-end')]).toEqual([[], ['end1', 'end2']]);
    expect([await end(p, 'end1'), await end(p, 'end2')]).toEqual([{ x: 140, y: 220 }, { x: 220, y: 220 }]);
    await pull(p, await end(p, 'end2'), 40, -20); // the viewBox scales by 4
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>line', attrs: { x2: 40, y2: 25 } }]);
    expect([await attr(p, '#dia line', 'x1'), await attr(p, '#dia line', 'y1')]).toEqual(['10', '30']);
    expect(await end(p, 'end2')).toEqual({ x: 260, y: 200 });
    await pull(p, await end(p, 'end1'), -20, 8, ['Shift']); // Shift snaps the angle to 45 degree steps
    const [m] = await svgMsgs(p);
    expect(m?.attrs).toMatchObject({ y1: 25 });
    expect(Object.keys(m?.attrs ?? {}).sort()).toEqual(['x1', 'y1']);
    await p.close();
  });

  it('a path edge handle scales it about the opposite edge, which stays fixed', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await enter(p, 382, 235);
    expect(await shown(p, '.sc-h')).toHaveLength(8);
    expect(await box(p, '#dia svg > path')).toEqual([300, 235, 480, 280]);
    await pull(p, await handle(p, 'w'), -90, 0);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { transform: 'matrix(1.5 0 0 1 -47.5 0)' } }]);
    expect(await box(p, '#dia svg > path')).toEqual([210, 235, 480, 280]);
    await p.close();
  });

  it('an Alt corner drag on a zero-height path scales only its width and keeps its y', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend', '<path d="M10 40 H30" stroke="#000" stroke-width="4"/>'));
    await enter(p, 180, 260);
    expect(await box(p, '#dia svg > path:last-of-type')).toEqual([140, 260, 220, 260]);
    await pull(p, await handle(p, 'sw'), -40, 20, ['Alt']); // about the centre: the height would grow on both sides
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path:1', attrs: { transform: 'matrix(2 0 0 1 -20 0)' } }]);
    expect(await box(p, '#dia svg > path:last-of-type')).toEqual([100, 260, 260, 260]);
    await p.close();
  });

  it('a corner drag on a path under 1 stage px thick leaves its thin axis unscaled', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend', '<path d="M10 40 L30 40.125" stroke="#000" stroke-width="4"/>'));
    await enter(p, 180, 260);
    await pull(p, await handle(p, 'se'), 40, 0); // 0.5 stage px tall: the 1 px clamp would double it
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path:1', attrs: { transform: 'matrix(1.5 0 0 1 -5 0)' } }]);
    await p.close();
  });

  it('a corner scale merges into the part\'s transform as one value, and a dashed part asks for a reload', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => { const el = document.querySelector('#dia svg > path') as SVGElement; el.setAttribute('transform', 'translate(10 5)'); el.style.strokeDasharray = '80'; });
    await enter(p, 422, 255);
    expect(await box(p, '#dia svg > path')).toEqual([340, 255, 520, 300]);
    await pull(p, await handle(p, 'se'), 180, 45);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { transform: 'matrix(2 0 0 2 -40 -28.75)' }, reload: true }]);
    expect(await box(p, '#dia svg > path')).toEqual([340, 255, 700, 345]);
    expect(await p.evaluate(() => (window as any).SageCanvas.svgMoveAttrs(document.querySelector('#dia svg > path'), 8, -4))).toEqual({ transform: 'matrix(2 0 0 2 -38 -29.75)' });
    await p.evaluate(() => (window as any).SageCanvas.select('dia>svg>g'));
    await msgs(p);
    await pull(p, await handle(p, 'e'), 0, 0); // a press that does not drag writes nothing
    expect(await svgMsgs(p)).toEqual([]);
    await p.close();
  });
});

describe('node mode and vertex drag (C2.12)', () => {
  const svgMsgs = async (p: Page) => (await msgs(p)).filter((m) => m.type === 'svg');
  const click2 = async (p: Page, x: number, y: number) => { const c = await at(p, x, y); await p.mouse.dblclick(c.x, c.y); };
  /** Enters the drawing and selects the Bezier path, then drops the messages. */
  const onPath = async (p: Page) => { await click2(p, 382, 235); await msgs(p); };
  const nodes = (p: Page) => p.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.sage-canvas-overlay .sc-node'))
    .filter((h) => h.style.display !== 'none').map((h) => { const r = h.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2].map(Math.round); }));
  const node = async (p: Page, n: number) => { const [x, y] = (await nodes(p))[n] as [number, number]; return { x, y }; };
  const mode = (p: Page) => p.evaluate(() => (window as any).SageCanvas.nodes);
  const d = (p: Page) => p.evaluate(() => document.querySelector('#dia svg > path')!.getAttribute('d'));
  const pull = async (p: Page, from: { x: number; y: number }, dx: number, dy: number, keys: string[] = []) => {
    for (const k of keys) await p.keyboard.down(k);
    await drag(p, from, dx, dy);
    for (const k of keys) await p.keyboard.up(k);
  };

  it('a double-click on the selected path shows its vertices; a vertex drag posts one svg message with its control', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onPath(p);
    expect(await mode(p)).toBeNull();
    await click2(p, 382, 235);
    expect(await mode(p)).toMatchObject({ key: 'dia>svg>path', attr: 'd' });
    expect(await nodes(p)).toEqual([[300, 280], [480, 280]]); // the viewBox scales by 4
    await msgs(p);
    await pull(p, await node(p, 1), 40, -20);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { d: 'M 50 45 C 60 30 90 25 105 40' } }]);
    expect(await nodes(p)).toEqual([[300, 280], [520, 260]]);
    await p.close();
  });

  it('Enter enters node mode on a transformed path, whose handles and drag go through its screen matrix', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onPath(p);
    await p.evaluate(() => document.querySelector('#dia svg > path')!.setAttribute('transform', 'rotate(90 50 45)'));
    await p.keyboard.press('Enter');
    expect(await nodes(p)).toEqual([[300, 280], [300, 460]]);
    await msgs(p);
    await pull(p, await node(p, 1), 40, 0); // screen right is the rotated path's -y
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { d: 'M 50 45 C 60 30 80 20 95 35' } }]);
    await p.close();
  });

  it('Shift keeps the move on the shared 15 degree step, and a vertex snaps to another within 6 px', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onPath(p);
    await p.keyboard.press('Enter');
    await msgs(p);
    await pull(p, await node(p, 1), 40, -12, ['Shift']); // -16.7 degrees: -15 on a 15 degree step, 0 on a 45 one
    const [x, y] = (await d(p))!.split(' ').slice(-2).map(Number) as [number, number];
    expect(Math.atan2(y - 45, x - 95) * 180 / Math.PI).toBeCloseTo(-15, 1);
    await p.evaluate(() => document.querySelector('#dia svg > path')!.setAttribute('d', 'M 50 45 C 60 30 80 30 95 45'));
    await p.evaluate(() => (window as any).SageCanvas.update());
    await msgs(p);
    await pull(p, await node(p, 1), -176, 4); // 5.7 px from vertex 0
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { d: 'M 50 45 C 60 30 35 30 50 45' } }]);
    await pull(p, await node(p, 1), 7, 0); // 7 px away: no snap
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { d: 'M 50 45 C 60 30 36.75 30 51.75 45' } }]);
    await p.close();
  });

  it('arrow keys nudge the selected vertex of a polygon, settling in one svg message', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend', '<polygon points="60,25 70,35 80,25" fill="#0c0"/>'));
    await click2(p, 380, 215);
    await p.keyboard.press('Enter');
    expect(await mode(p)).toMatchObject({ key: 'dia>svg>polygon', attr: 'points', sel: null });
    const v = await node(p, 1);
    await p.mouse.click(v.x, v.y);
    expect(await mode(p)).toMatchObject({ sel: 1 });
    await msgs(p);
    for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowRight');
    await p.keyboard.press('Shift+ArrowDown');
    await p.waitForFunction(() => !(window as any).SageCanvas.nudge);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>polygon', attrs: { points: '60,25 71,37.5 80,25' } }]);
    await p.close();
  });

  it('Escape leaves node mode and keeps the path selected; a second Escape goes up', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onPath(p);
    await p.keyboard.press('Enter');
    expect(await nodes(p)).toHaveLength(2);
    await msgs(p);
    await p.keyboard.press('Escape');
    expect([await mode(p), await nodes(p), await msgs(p)]).toEqual([null, [], []]);
    // node mode takes Escape ahead of the scope, so the drawing stays entered
    expect(await p.evaluate(() => [(window as any).SageCanvas.sel, (window as any).SageCanvas.scope])).toEqual(['dia>svg>path', 'dia>svg']);
    await p.keyboard.press('Escape');
    expect(await p.evaluate(() => (window as any).SageCanvas.sel)).not.toBe('dia>svg>path');
    await p.close();
  });
  it('Escape during a vertex drag waits for the release, which posts one message; vertex 0 drags too', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    const errors: string[] = [];
    p.on('pageerror', (err) => errors.push(err.message));
    await onPath(p);
    await p.keyboard.press('Enter');
    await msgs(p);
    const v = await node(p, 0);
    await p.mouse.move(v.x, v.y);
    await p.mouse.down();
    await p.mouse.move(v.x + 20, v.y - 10, { steps: 3 });
    await p.keyboard.press('Escape');
    await p.mouse.move(v.x + 40, v.y - 20, { steps: 3 });
    await p.mouse.up();
    expect(errors).toEqual([]);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { d: 'M 60 40 C 70 25 80 30 95 45' } }]);
    expect(await mode(p)).toMatchObject({ key: 'dia>svg>path', sel: 0 });
    await p.close();
  });

  it('a host rewrite drops a stale vertex, and adding to the selection leaves node mode', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true, build: true });
    const errors: string[] = [];
    p.on('pageerror', (err) => errors.push(err.message));
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend', '<polygon points="60,25 70,35 80,25" fill="#0c0"/>'));
    await click2(p, 380, 215);
    await p.keyboard.press('Enter');
    const v = await node(p, 2);
    await p.mouse.click(v.x, v.y);
    await p.evaluate(() => { document.querySelector('#dia svg > polygon')!.setAttribute('points', '60,25 70,35'); (window as any).SageCanvas.update(); });
    await p.keyboard.press('ArrowRight');
    expect(await mode(p)).toMatchObject({ key: 'dia>svg>polygon', sel: null });
    await p.evaluate(() => (window as any).SageCanvas.toggle('rot'));
    expect([errors, await mode(p), await nodes(p)]).toEqual([[], null, []]);
    expect((await msgs(p)).at(-1)).toMatchObject({ type: 'selection', id: 'rot', ids: ['dia', 'rot'] });
    await p.close();
  });
});

describe('add and remove vertices (C2.14)', () => {
  const click2 = async (p: Page, x: number, y: number) => { const c = await at(p, x, y); await p.mouse.dblclick(c.x, c.y); };
  const nodes = (p: Page) => p.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.sage-canvas-overlay .sc-node'))
    .filter((h) => h.style.display !== 'none').map((h) => { const r = h.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2].map(Math.round); }));
  /** Node mode on the Bezier path with its d set to `d`, the messages dropped. */
  const onD = async (p: Page, d: string) => {
    await click2(p, 382, 235);
    await p.keyboard.press('Enter');
    await p.evaluate((d) => { document.querySelector('#dia svg > path')!.setAttribute('d', d); (window as any).SageCanvas.update(); }, d);
    await msgs(p);
  };
  const pick = async (p: Page, n: number) => { const [x, y] = (await nodes(p))[n] as [number, number]; await p.mouse.click(x, y); await msgs(p); };
  const id = 'dia>svg>path';

  it('a double-click splits a line at the nearest point and a curve by de Casteljau, in one svg message', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onD(p, 'M 60 25 L 80 25');
    await click2(p, 380, 200);
    expect(await msgs(p)).toEqual([{ type: 'svg', id, attrs: { d: 'M 60 25 L 70 25 L 80 25' } }]);
    expect(await nodes(p)).toHaveLength(3);
    await p.evaluate(() => { document.querySelector('#dia svg > path')!.setAttribute('d', 'M 50 45 C 60 30 80 30 95 45'); (window as any).SageCanvas.update(); });
    await msgs(p);
    await click2(p, 382, 235);
    const all = await msgs(p), d: string = (all[0] as any)?.attrs?.d ?? '';
    expect([all.length, d]).toEqual([1, expect.stringMatching(/^M 50 45 C [\d. ]+ C [\d. ]+ 95 45$/)]);
    const v = d.split(/[MC ]+/).filter(Boolean).map(Number), t = (v[2]! - 50) / 10; // the first control is lerp(P0, P1, t)
    const bez = (a: number, b: number, c: number, e: number) => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * e;
    expect([t > 0.4 && t < 0.6, Math.abs(v[6]! - bez(50, 60, 80, 95)) < 0.05, Math.abs(v[7]! - bez(45, 30, 30, 45)) < 0.05]).toEqual([true, true, true]);
    expect(await nodes(p)).toHaveLength(3);
    await p.close();
  });

  it('a double-click splits a polygon edge', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend', '<polygon points="60,25 70,35 80,25" fill="#0c0"/>'));
    await click2(p, 380, 215);
    await p.keyboard.press('Enter');
    await msgs(p);
    await click2(p, 360, 220);
    expect(await msgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>polygon', attrs: { points: '60,25 65,30 70,35 80,25' } }]);
    await click2(p, 380, 200); // the closing edge, from the last point back to the first
    expect(await msgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>polygon', attrs: { points: '60,25 65,30 70,35 80,25 70,25' } }]);
    await p.close();
  });

  it('a double-click on an arc is refused with a reason', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onD(p, 'M 60 25 A 10 10 0 0 0 80 25'); // the lower half circle, through (70, 35)
    await click2(p, 380, 240);
    expect(await msgs(p)).toEqual([{ type: 'refused', id, reason: 'arc' }]);
    await p.close();
  });

  it('a double-click on a vertex, or on a fill far from every segment, posts nothing', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onD(p, 'M 60 25 L 80 25');
    await click2(p, 420, 200);
    const [x, y] = (await nodes(p))[1] as [number, number];
    await p.mouse.dblclick(x + 5, y);
    expect(await msgs(p)).toEqual([]);
    await p.evaluate(() => {
      const e = document.querySelector('#dia svg > path')!;
      e.setAttribute('d', 'M 50 25 L 90 25 L 90 60 A 20 10 0 0 1 50 60 Z'); e.setAttribute('fill', '#0c0'); (window as any).SageCanvas.update();
    });
    await click2(p, 380, 240);
    expect(await msgs(p)).toEqual([]);
    await p.close();
  });

  it('Delete removes the selected vertex; curves on both sides merge into one C from the outer handles', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onD(p, 'M 60 25 L 70 35 L 80 25');
    await pick(p, 1);
    await p.keyboard.press('Delete');
    expect(await msgs(p)).toEqual([{ type: 'svg', id, attrs: { d: 'M 60 25 L 80 25' } }]);
    await p.evaluate(() => { document.querySelector('#dia svg > path')!.setAttribute('d', 'M 50 45 C 60 30 65 30 70 35 C 75 40 80 30 95 45'); (window as any).SageCanvas.update(); });
    await pick(p, 1);
    await p.keyboard.press('Backspace');
    expect(await msgs(p)).toEqual([{ type: 'svg', id, attrs: { d: 'M 50 45 C 60 30 80 30 95 45' } }]);
    expect(await nodes(p)).toHaveLength(2);
    await p.close();
  });

  it('removing a vertex is refused when fewer than 2 would remain', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onD(p, 'M 50 45 C 60 30 80 30 95 45');
    await pick(p, 0);
    await p.keyboard.press('Delete');
    expect(await msgs(p)).toEqual([{ type: 'refused', id, reason: 'min-vertices' }]);
    expect(await p.evaluate(() => document.querySelector('#dia svg > path')!.getAttribute('d'))).toBe('M 50 45 C 60 30 80 30 95 45');
    await p.close();
  });

  it('in node mode Delete does not post an element delete, with or without a selected vertex', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true, build: true });
    await onD(p, 'M 60 25 L 70 35 L 80 25');
    await p.keyboard.press('Delete');
    expect(await msgs(p)).toEqual([]);
    await pick(p, 2);
    await p.keyboard.press('Delete');
    expect(await msgs(p)).toEqual([{ type: 'svg', id, attrs: { d: 'M 60 25 L 70 35' } }]);
    expect(await p.evaluate(() => (window as any).SageCanvas.sel)).toBe(id);
    await p.close();
  });
});

describe('Bezier control handles (C2.13)', () => {
  const click2 = async (p: Page, x: number, y: number) => { const c = await at(p, x, y); await p.mouse.dblclick(c.x, c.y); };
  const centre = (p: Page, q: string) => p.evaluate((q) => Array.from(document.querySelectorAll<HTMLElement>(q))
    .filter((h) => h.style.display !== 'none').map((h) => { const r = h.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; }), q);
  /** Selects the Bezier path with d, enters node mode and presses vertex 1, then drops the messages. */
  const onVertex = async (p: Page, d: string) => {
    await click2(p, 382, 235);
    await p.evaluate((d) => document.querySelector('#dia svg > path')!.setAttribute('d', d), d);
    await p.keyboard.press('Enter');
    const v = (await centre(p, '.sage-canvas-overlay .sc-node'))[1]!;
    await p.mouse.click(v.x, v.y);
    await msgs(p);
  };
  const ctl = async (p: Page, which: string) => (await centre(p, `.sage-canvas-overlay .sc-ctl[data-c=${which}]`))[0]!;
  const pull = async (p: Page, from: { x: number; y: number }, dx: number, dy: number, keys: string[] = []) => {
    for (const k of keys) await p.keyboard.down(k);
    await drag(p, from, dx, dy);
    for (const k of keys) await p.keyboard.up(k);
  };
  const svgMsgs = async (p: Page) => (await msgs(p)).filter((m) => m.type === 'svg');
  const D = 'M 50 45 C 60 30 80 30 95 45 C 104 57 130 60 140 45';

  it('the pressed vertex shows its in and out handles; dragging one keeps the other collinear at its own length', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onVertex(p, D);
    expect([await ctl(p, 'in'), await ctl(p, 'out')]).toEqual([{ x: 420, y: 220 }, { x: 516, y: 328 }]);
    await pull(p, await ctl(p, 'in'), -4, 12); // (80, 30) to (79, 33): the out handle turns to (107, 54)
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { d: 'M 50 45 C 60 30 79 33 95 45 C 107 54 130 60 140 45' } }]);
    expect(await ctl(p, 'out')).toEqual({ x: 528, y: 316 });
    await p.close();
  });

  it('Alt moves one handle alone', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onVertex(p, D);
    await pull(p, await ctl(p, 'in'), -4, 12, ['Alt']);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { d: 'M 50 45 C 60 30 79 33 95 45 C 104 57 130 60 140 45' } }]);
    await p.close();
  });

  it('an S whose reflected handle changes is written as a C, and every other segment keeps its bytes', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onVertex(p, 'M50,45 C60,30 80,30 95,45 S130,60 140,45 s30-15 40 0');
    expect(await ctl(p, 'out')).toEqual({ x: 540, y: 340 }); // the S's implied (110, 60)
    await pull(p, await ctl(p, 'out'), 8, 8); // to (112, 62): the in handle keeps its line and length
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { d: 'M50,45 C60,30 80,30 95,45 C112 62 130,60 140,45 s30-15 40 0' } }]);
    // a T reflects the Q before it: moving that control writes the T as a Q, and the next T keeps its shape
    expect(await p.evaluate(() => (window as any).SageCanvas.pathd.setHandle('M 0 0 Q 10 10 20 0 T 40 0 T 60 0', 1, 'in', 10, 20, 'd', false)))
      .toBe('M 0 0 Q 10 20 20 0 Q 30 -10 40 0 T 60 0');
    // in a comma-separated implicit S chain, the letter a repeat gains takes the comma's place
    const chain = await p.evaluate(() => { const P = (window as any).SageCanvas.pathd, c = 'M50,45 C60,30 80,30 95,45 S130,60,140,45,150,30,160,45';
      return [P.setHandle(c, 1, 'out', 112, 62, 'd', false), P.setHandle(c, 2, 'out', 170, 70, 'd', false)].map((d) => { P.parse(d); return d; }); });
    expect(chain).toEqual(['M50,45 C60,30 80,30 95,45 C112 62 130,60,140,45 S150,30,160,45', 'M50,45 C60,30 80,30 95,45 S130,60,140,45 C170 70 150,30,160,45']);
    await p.close();
  });

  it('a handle on top of its vertex is hidden, so a second press on the vertex still moves it', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onVertex(p, 'M 50 45 L 95 45 S 130 60 140 45'); // the S implies a control at (95, 45)
    expect(await centre(p, '.sage-canvas-overlay .sc-ctl')).toEqual([]);
    await drag(p, { x: 480, y: 280 }, 8, 4);
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { d: 'M 50 45 L 97 46 S 130 60 140 45' } }]);
    await p.close();
  });

  it('the turned handle keeps the source precision, and an S first segment is no TypeError', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await onVertex(p, D);
    await pull(p, await ctl(p, 'in'), -3, 10); // (80, 30) to (79.25, 32.5): the out handle at 3 decimals, as the dragged one
    expect(await svgMsgs(p)).toEqual([{ type: 'svg', id: 'dia>svg>path', attrs: { d: 'M 50 45 C 60 30 79.25 32.5 95 45 C 106.749 54.325 130 60 140 45' } }]);
    expect(await p.evaluate(() => { const P = (window as any).SageCanvas.pathd;
      return [P.setHandle('M 50 45 C 60 30 80 30 95 45 C 104 57 130 60 140 45', 1, 'in', 79.3, 33.1, 'd', true, 2), P.setHandle('S 0 0 10 10', 0, 'in', 7, 7, 'd')]; }))
      .toEqual(['M 50 45 C 60 30 79.3 33.1 95 45 C 106.95 54.06 130 60 140 45', 'S 7 7 10 10']);
    await p.close();
  });
});

describe('node mode report (C2.15)', () => {
  it('opts.reportNodes posts the vertex count and selected vertex once per change, and the end of node mode', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    const c = await at(p, 382, 235);
    await p.mouse.dblclick(c.x, c.y);
    await p.evaluate(() => { const C = (window as any).SageCanvas; C.opts.reportNodes = true; document.querySelector('#dia svg > path')!.setAttribute('d', 'M 60 25 L 70 35.5 L 80 25'); C.update(); });
    await msgs(p);
    await p.keyboard.press('Enter');
    const id = 'dia>svg>path';
    expect(await msgs(p)).toEqual([{ type: 'nodes', id, active: true, count: 3, selected: null }]);
    const h = await p.evaluate(() => { const r = document.querySelectorAll('.sage-canvas-overlay .sc-node')[1]!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await p.mouse.click(h.x, h.y);
    expect((await msgs(p)).filter((m) => m.type === 'nodes')).toEqual([{ type: 'nodes', id, active: true, count: 3, selected: { index: 1, x: 70, y: 35.5 } }]);
    await p.evaluate(() => (window as any).SageCanvas.update());
    expect(await msgs(p)).toEqual([]);
    await p.keyboard.press('Escape');
    expect(await msgs(p)).toEqual([{ type: 'nodes', active: false }]);
    await p.close();
  });
});

describe('attaching existing lines and arrowheads (C5.7)', () => {
  /** The DIAGRAM page with a copy of dfb's #nl1 (a plain line from #bugchip to #need1 in an id-less g). */
  const opened = async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend',
      '<div id="bugchip" style="position:absolute;left:885px;top:470px;width:150px;height:60px;z-index:1;background:#c33"></div>'
      + '<svg id="needlines" viewBox="0 0 1920 1080" style="position:absolute;inset:0;width:1920px;height:1080px;pointer-events:none;z-index:0">'
      + '<g fill="none" stroke="#c7c7cc" stroke-width="3"><path id="nl1" d="M 905 500 L 650 420"/><path data-head-of="w1" d="M 0 0 L 1 1 Z"/></g></svg>'
      + '<div id="need1" style="position:absolute;left:420px;top:300px;width:260px;height:200px;background:#eee"></div>'));
    return p;
  };
  const call = (p: Page, fn: string, ...args: unknown[]) => p.evaluate(([fn, args]) => (window as any).SageCanvas[fn as string](...(args as unknown[])), [fn, args] as const);

  it('attachGuess(\'nl1\') names the element under each end at the anchor its point is on', async () => {
    const p = await opened();
    const guess = await call(p, 'attachGuess', 'nl1');
    expect(guess).toEqual({ 'data-from': 'bugchip', 'data-from-anchor': '0.1333,0.5', 'data-to': 'need1', 'data-to-anchor': '0.8846,0.6' });
    expect(await call(p, 'attachGuess', 'dia>svg>path')).toBeNull(); // no end over another object
    expect(await call(p, 'attachGuess', 'w1')).toBeNull(); // already a connector
    await p.evaluate(() => document.getElementById('nl1')!.setAttribute('data-head-of', 'w1'));
    expect(await call(p, 'attachGuess', 'nl1')).toBeNull(); // a head never becomes a connector
    await p.close();
  });

  it('attachGuess skips the line\'s own id\'d head in a hit-testable svg, and refuses a two-leg d', async () => {
    const p = await opened();
    const guess = await p.evaluate(() => {
      const nl1 = document.getElementById('nl1')!, C = (window as any).SageCanvas;
      Object.assign(document.getElementById('needlines')!.style, { pointerEvents: 'auto', zIndex: '2' }); // over #need1
      nl1.insertAdjacentHTML('afterend', `<path id="nl1-head" data-head-of="nl1" fill="#c7c7cc" stroke-width="20" d="${C.wires.headPath('M 905 500 L 650 420', 'to')}"/>`);
      const head = C.attachGuess('nl1');
      nl1.setAttribute('d', 'M 905 500 L 650 500 L 650 420');
      return [head?.['data-to'], C.attachGuess('nl1')];
    });
    expect(guess).toEqual(['need1', null]);
    await p.close();
  });

  it('the route of the guessed ends reproduces d within 0.5', async () => {
    const p = await opened();
    const route = await p.evaluate(() => {
      const C = (window as any).SageCanvas, path = document.getElementById('nl1')!;
      for (const [n, v] of Object.entries(C.attachGuess('nl1') as Record<string, string>)) path.setAttribute(n, v);
      return C.wires.routeOf(path) as string;
    });
    const nums = (d: string) => d.match(/-?[\d.]+/g)!.map(Number);
    expect(route).toMatch(/^M [\d.]+ [\d.]+ L [\d.]+ [\d.]+$/);
    nums(route).forEach((v, i) => expect(Math.abs(v - nums('M 905 500 L 650 420')[i]!)).toBeLessThanOrEqual(0.5));
    await p.close();
  });

  it('a head on is a path with a free id, the line\'s colour and the head d; a head off names an id-less head by address', async () => {
    const p = await opened();
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend', '<i id="w1-head"></i>'));
    const d = await p.evaluate(() => (window as any).SageCanvas.wires.headPath('M 300 300 L 800 700', 'to'));
    expect(await call(p, 'headInsert', 'w1', 'to')).toEqual({ parent: 's1-x-wires', attrs: { id: 'w1-head-2', d, fill: '#000', 'data-head-of': 'w1', 'data-head': 'to' } });
    expect(await call(p, 'headKey', 'w1', 'to')).toBe('needlines>g>path:1');
    expect(await call(p, 'headKey', 'w1', 'from')).toBeNull();
    expect(await call(p, 'headInsert', 'nl1', 'to')).toBeNull(); // not a connector
    await p.close();
  });

  it('a head on a token-stroked connector takes the token, so it follows the theme with its line', async () => {
    const p = await opened();
    /** headInsert's fill after w1's stroke is written as `style`, as a `stroke` attribute, or on its layer. */
    const fill = (on: 'style' | 'attr' | 'layer', v: string) => p.evaluate(([on, v]) => {
      const w = document.getElementById('w1')!;
      w.removeAttribute('stroke'); w.removeAttribute('style');
      if (on === 'style') w.setAttribute('style', `stroke:${v}`);
      else (on === 'attr' ? w : w.parentElement!).setAttribute('stroke', v);
      return (window as any).SageCanvas.headInsert('w1', 'to').attrs.fill as string;
    }, [on, v] as const);
    expect(await fill('style', 'var(--ink)')).toBe('var(--ink)');
    expect(await fill('attr', 'var(--accent)')).toBe('var(--accent)');
    expect(await fill('layer', 'currentColor')).toBe('currentColor');
    await p.close();
  });
});
