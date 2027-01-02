// canvas.js drawing scope (C1b) on the DIAGRAM page: a scaled drawing with a g wrapper, shapes,
// text and a Bezier path, a wire layer, an outermost svg and a CSS-rotated box.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { assignId, resolveAddress, setText } from '../../core/src/edit-html.ts';
import { applyPatches } from '../../core/src/patch.ts';
import { at, hit, msgs, open, sel, tmp, useCanvasHarness } from './canvas-harness.ts';

const REPO = path.resolve(import.meta.dirname, '../../..');
// The ISSTA talk is compiled for its loop ring (C3.3); the rest uses the synthetic pages.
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
    // the rect and the path really are under those points, and the wire layer takes no hits
    const under = async (x: number, y: number) => { const c = await at(p, x, y); return p.evaluate(([x, y]) => document.elementsFromPoint(x, y).map((e) => e.localName), [c.x, c.y] as const); };
    expect(await under(180, 140)).toContain('rect');
    expect(await under(382, 235)).toContain('path');
    expect(await under(550, 500)).not.toContain('path');
    expect(await hit(p, 550, 500)).toBeNull();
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

describe('the in-place SVG text editor (C3.1)', () => {
  const edit = (p: Page, key: string) => p.evaluate((k) => (window as any).SageCanvas.editSvgText(k), key);
  const text = (p: Page) => p.evaluate(() => document.querySelector('#dia svg > text')!.textContent);
  const input = (p: Page) => p.evaluate(() => {
    const i = document.querySelector('input.sc-svg-text') as HTMLInputElement | null;
    return i && { value: i.value, focused: document.activeElement === i };
  });

  it('retypes the text live and commits an escaped text message on Enter', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    expect(await edit(p, 'dia>svg>text')).toBe(true);
    expect(await input(p)).toEqual({ value: 'label', focused: true });
    await p.keyboard.type('a<b & c>');
    expect(await text(p)).toBe('a<b & c>'); // the drawing follows the typing
    await msgs(p);
    await p.keyboard.press('Enter');
    expect(await msgs(p)).toEqual([{ type: 'text', id: 'dia>svg>text', html: 'a&lt;b &amp; c&gt;' }]);
    expect(await input(p)).toBeNull();
    expect(await p.evaluate(() => (window as any).SageCanvas.selection())).toBe('dia>svg>text');
    await p.close();
  });

  it('Escape restores the text and posts nothing, an unchanged Enter neither, and a press elsewhere commits', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await edit(p, 'dia>svg>text');
    await p.keyboard.type('fix');
    expect(await text(p)).toBe('fix');
    await msgs(p);
    await p.keyboard.press('Escape');
    expect(await text(p)).toBe('label');
    expect(await input(p)).toBeNull();
    expect(await msgs(p)).toEqual([]);
    expect(await p.evaluate(() => (window as any).SageCanvas.selection())).toBe('dia>svg>text'); // the Escape did not go up a level
    await edit(p, 'dia>svg>text');
    await p.keyboard.press('Enter');
    expect((await msgs(p)).filter((m) => m.type === 'text')).toEqual([]);
    await edit(p, 'dia>svg>text');
    await p.keyboard.type('fix');
    const c = await at(p, 1800, 1000);
    await p.mouse.click(c.x, c.y);
    expect((await msgs(p)).find((m) => m.type === 'text')).toEqual({ type: 'text', id: 'dia>svg>text', html: 'fix' });
    expect(await input(p)).toBeNull();
    await p.close();
  });

  it('refuses a text holding tspans, and edits the tspan itself', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend',
      '<text id="tt" x="5" y="48" font-size="4"><tspan>one</tspan><tspan> two</tspan></text>'));
    await msgs(p);
    expect(await edit(p, 'tt')).toBe(false);
    expect(await msgs(p)).toEqual([{ type: 'refused', id: 'tt', reason: 'svg-text-parts' }]);
    expect(await input(p)).toBeNull();
    expect(await edit(p, 'tt>tspan:1')).toBe(true);
    await p.keyboard.type(' three');
    await p.keyboard.press('Enter');
    expect((await msgs(p)).find((m) => m.type === 'text')).toEqual({ type: 'text', id: 'tt>tspan:1', html: ' three' });
    expect(await p.evaluate(() => document.getElementById('tt')!.innerHTML)).toBe('<tspan>one</tspan><tspan> three</tspan>');
    await p.close();
  });

  it('refuses text that is not axis-aligned: an SVG rotate, a CSS-rotated box, a textPath, glyph rotate, a flip', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend',
      '<text id="rt" x="50" y="25" font-size="6" transform="rotate(30 50 25)">tilted</text>'));
    await msgs(p);
    expect(await edit(p, 'rt')).toBe(false);
    expect(await msgs(p)).toEqual([{ type: 'refused', id: 'rt', reason: 'svg-text-rotated' }]);
    await p.evaluate(() => { document.getElementById('dia')!.style.transform = 'rotate(20deg)'; });
    expect(await edit(p, 'dia>svg>text')).toBe(false);
    expect(await msgs(p)).toEqual([{ type: 'refused', id: 'dia>svg>text', reason: 'svg-text-rotated' }]);
    await p.evaluate(() => { document.getElementById('dia')!.style.transform = ''; document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend',
      '<path id="cp" d="M10 40 Q50 0 90 40" fill="none"/><text font-size="6"><textPath href="#cp"><tspan id="tp">x</tspan></textPath></text>'
      + '<text id="gr" x="10" y="45" font-size="6" rotate="0 15">ab</text><text id="fl" x="10" y="50" font-size="6" style="scale: -1 1">ab</text>'); });
    for (const id of ['tp', 'gr', 'fl']) {
      expect(await edit(p, id)).toBe(false);
      expect(await msgs(p)).toEqual([{ type: 'refused', id, reason: 'svg-text-rotated' }]);
    }
    await p.close();
  });

  it('moves the caret on a forwarded arrow (the Mac menu takes bare arrows), and keeps the IME Enter', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await edit(p, 'dia>svg>text');
    const key = (name: string, shift = false) => p.evaluate(([n, s]) => {
      const c = (window as any).SageCanvas, i = document.querySelector('input.sc-svg-text') as HTMLInputElement;
      return [c.key(n, { shift: s }), i.selectionStart, i.selectionEnd];
    }, [name, shift] as const);
    expect(await key('ArrowRight')).toEqual([true, 5, 5]);
    expect(await key('ArrowLeft')).toEqual([true, 4, 4]);
    expect(await key('ArrowLeft', true)).toEqual([true, 3, 4]);
    await p.keyboard.type('X');
    expect(await text(p)).toBe('labXl');
    await p.evaluate(() => document.querySelector('input.sc-svg-text')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true })));
    expect(await input(p)).toEqual({ value: 'labXl', focused: true });
    await p.close();
  });

  it('shows line breaks as the drawing does, restores the raw text on Escape, and follows a stage resize', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    const raw = '\n    Fix the\n  patch\n  ';
    await p.evaluate((t) => { const s = document.querySelector('#dia svg')!; s.insertAdjacentHTML('beforeend', '<text id="ml" x="5" y="48" font-size="4"></text><text id="pr" x="5" y="44" font-size="4" xml:space="preserve">a\nb</text>'); s.lastElementChild!.previousElementSibling!.textContent = t; }, raw);
    await edit(p, 'pr');
    expect((await input(p))?.value).toBe('a b');
    await edit(p, 'ml');
    expect((await input(p))?.value).toBe('Fix the patch');
    await p.keyboard.press('Escape');
    expect(await p.evaluate(() => document.getElementById('ml')!.textContent)).toBe(raw);
    await edit(p, 'dia>svg>text');
    await p.setViewportSize({ width: 960, height: 540 });
    await p.waitForFunction(() => document.querySelector('.stage')!.getBoundingClientRect().width < 1000); // the stage refitted
    const d = await p.evaluate(() => {
      const t = document.querySelector('#dia svg > text')!.getBoundingClientRect(), b = document.querySelector('input.sc-svg-text')!.getBoundingClientRect();
      return Math.abs(b.left - t.left) + Math.abs(b.top - t.top);
    });
    expect(d).toBeLessThan(1);
    await p.close();
  });

  it('opens a visible input on an emptied text, and refuses a text that does not show', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await edit(p, 'dia>svg>text');
    await p.keyboard.press('Backspace');
    await p.keyboard.press('Enter');
    await edit(p, 'dia>svg>text');
    const g = await p.evaluate(() => { const i = document.querySelector('input.sc-svg-text') as HTMLInputElement, b = i.getBoundingClientRect(); return [b.width > 0, b.height > 0, parseFloat(i.style.fontSize)]; });
    expect(g[0] && g[1]).toBe(true);
    expect(g[2]).toBeCloseTo(32, 0);
    await p.keyboard.press('Escape');
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend', '<defs><text id="dt">x</text></defs>'));
    expect(await edit(p, 'dt')).toBe(false);
    expect(await input(p)).toBeNull();
    await p.close();
  });

  // CI runs this file in WebKit too (SAGE_CANVAS_BROWSER=webkit): the input is placed from the
  // client box and the bbox, not getScreenCTM, whose CSS-transform handling differs by engine.
  it('lays the input over the text\'s client box at the drawn font size, in WebKit as in Chromium', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await edit(p, 'dia>svg>text');
    const g = await p.evaluate(() => {
      const t = document.querySelector('#dia svg > text')!.getBoundingClientRect();
      const i = document.querySelector('input.sc-svg-text') as HTMLInputElement, b = i.getBoundingClientRect();
      const near = (a: number, b: number) => Math.abs(a - b) < 1;
      return { over: near(b.left, t.left) && near(b.top, t.top) && near(b.height, t.height) && b.width >= t.width, size: parseFloat(getComputedStyle(i).fontSize) };
    });
    expect(g.over).toBe(true);
    expect(g.size).toBeCloseTo(32, 0); // font-size 8 in a drawing scaled 4x, at stage scale 1
    await p.close();
  });
});

describe('SVG text in the canvas (C3.3)', () => {
  const input = (p: Page) => p.evaluate(() => (document.querySelector('input.sc-svg-text') as HTMLInputElement | null)?.value ?? null);
  const canvas = <T,>(p: Page, fn: string) => p.evaluate((f) => (window as any).SageCanvas[f](), fn) as Promise<T>;

  it('typing on a selected SVG text starts an edit, and Enter starts one too', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => (window as any).SageCanvas.select('dia>svg>text'));
    await p.keyboard.type('s!');
    expect(await input(p)).toBe('labels!');
    expect(await p.evaluate(() => document.querySelector('#dia svg > text')!.textContent)).toBe('labels!');
    await p.keyboard.press('Escape');
    await p.keyboard.press('Enter');
    expect(await input(p)).toBe('label');
    await p.close();
  });

  it('takeText ends the edit and returns the message without posting it; commitText posts it', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    expect(await canvas(p, 'takeText')).toBeNull();
    await p.evaluate(() => (window as any).SageCanvas.editSvgText('dia>svg>text'));
    await p.keyboard.type('fix');
    await msgs(p);
    expect(await canvas(p, 'takeText')).toEqual({ type: 'text', id: 'dia>svg>text', html: 'fix' });
    expect(await msgs(p)).toEqual([]);
    expect(await input(p)).toBeNull();
    await p.evaluate(() => (window as any).SageCanvas.editSvgText('dia>svg>text'));
    await p.keyboard.type('a&b');
    expect(await canvas(p, 'commitText')).toEqual({ type: 'text', id: 'dia>svg>text', html: 'a&amp;b' });
    expect(await msgs(p)).toEqual([{ type: 'text', id: 'dia>svg>text', html: 'a&amp;b' }]);
    await p.close();
  });

  it('Tab commits the edit and moves on to the next text of the drawing, keeping the scope', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend',
      '<text x="5" y="48" font-size="4">second</text><text x="5" y="44" font-size="4"><tspan>a</tspan></text>'));
    const c = await p.evaluate(() => { const r = document.querySelector('#dia svg > text')!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await p.mouse.dblclick(c.x, c.y);
    expect(await input(p)).toBe('label');
    await p.keyboard.type('fix');
    await msgs(p);
    await p.keyboard.press('Tab');
    const all = await msgs(p);
    expect(all[0]).toEqual({ type: 'text', id: 'dia>svg>text', html: 'fix' });
    expect(all.filter((m) => m.type === 'select').pop()).toMatchObject({ id: 'dia>svg>text:1', scope: 'dia>svg' });
    expect(await input(p)).toBeNull();
    await p.keyboard.press('Enter'); // the next one retypes; Tab skips the text holding a tspan, to the tspan, then wraps
    await p.keyboard.press('Tab');
    expect((await msgs(p)).filter((m) => m.type === 'select').pop()).toMatchObject({ id: 'dia>svg>text:2>tspan', scope: 'dia>svg' });
    await p.keyboard.press('Enter');
    await p.keyboard.press('Shift+Tab');
    expect((await msgs(p)).filter((m) => m.type === 'select').pop()).toMatchObject({ id: 'dia>svg>text:1', scope: 'dia>svg' });
    await p.close();
  });

  it('typing on a text that cannot be retyped posts one refusal for the gesture, not one per key', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend',
      '<text id="tt" x="5" y="48" font-size="4"><tspan>one</tspan><tspan> two</tspan></text>'));
    await p.evaluate(() => (window as any).SageCanvas.select('tt'));
    await msgs(p);
    await p.keyboard.type('abc');
    expect(await msgs(p)).toEqual([{ type: 'refused', id: 'tt', reason: 'svg-text-parts' }]);
    expect(await p.evaluate(() => document.getElementById('tt')!.textContent)).toBe('one two');
    await p.evaluate(() => (window as any).SageCanvas.select('tt')); // a new selection refuses again
    await msgs(p);
    await p.keyboard.type('d');
    expect(await msgs(p)).toEqual([{ type: 'refused', id: 'tt', reason: 'svg-text-parts' }]);
    await p.close();
  });

  it('a double-click in scope on a tspan retypes that tspan', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { diagram: true });
    await p.evaluate(() => document.querySelector('#dia svg')!.insertAdjacentHTML('beforeend',
      '<text id="tt" x="5" y="48" font-size="4"><tspan>one</tspan><tspan> two</tspan></text>'));
    const c = await p.evaluate(() => {
      const r = document.querySelectorAll('#tt tspan')[1]!.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await p.mouse.dblclick(c.x, c.y);
    expect(await input(p)).toBe(' two');
    await p.keyboard.type(' three');
    await msgs(p);
    await p.keyboard.press('Enter');
    expect((await msgs(p)).find((m) => m.type === 'text')).toEqual({ type: 'text', id: 'tt>tspan:1', html: ' three' });
    await p.close();
  });

  it('a double-click on the issta26 .loopring text retypes it: the file has >fix< and undo is identical', async () => {
    const p = await open(path.join(tmp, 'build/index.html'), { diagram: true });
    await p.evaluate(() => (window as any).T.seek(157)); // tools.cr: the ChatRepair card shows
    const c = await p.evaluate(() => {
      const r = document.querySelector('#tc-cr .loopring text')!.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await p.mouse.dblclick(c.x, c.y);
    expect(await input(p)).toBe('patch');
    await p.keyboard.type('fix');
    await msgs(p);
    await p.keyboard.press('Enter');
    const id = 'tc-cr>div.mech>div.loopring>svg>text';
    expect(await msgs(p)).toEqual([{ type: 'text', id, html: 'fix' }]);
    await p.close();
    // the host gives the addressed text an id, then applies setText to the scene's source
    const file = 'scenes/tools.html', src = { path: file, text: fs.readFileSync(path.join(REPO, 'fixtures/issta26', file), 'utf8') };
    const { el } = resolveAddress(src, id);
    expect(src.text.slice(el.loc.startTag!.endOffset, el.loc.endTag!.startOffset)).toBe('patch');
    const named = assignId(src, id, new Set());
    const edit = setText(named.scene, named.id, 'fix');
    const after = applyPatches(named.scene.text, edit.patches);
    expect(after).toContain('>fix</text>');
    expect(applyPatches(after, edit.inverse)).toBe(named.scene.text);
  });
});
