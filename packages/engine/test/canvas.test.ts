// canvas.js in Playwright WebKit or Chromium (PLAN 12.4): hit testing, drag with and without snapping,
// resize keeping the opposite edge, in-place text commit/cancel/refusal, keyboard-only
// operation, and the exact messages the host receives. A synthetic stage gives exact geometry;
// the compiled ISSTA fixture checks hit testing against real motion and text.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';
import { describe, expect, it } from 'vitest';
import { allMsgs, at, drag, handle, hit, msgs, open, sel, SRC, style, SYNTHETIC, tmp, useCanvasHarness, type Msg } from './canvas-harness.ts';

useCanvasHarness();

describe('hit testing', () => {
  it('picks the topmost visible object with an id, skipping invisible ones and backgrounds', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    expect(await hit(p, 150, 150)).toBe('a'); // #ghost is on top but at opacity 0; #black too
    expect(await hit(p, 700, 500)).toBe('b');
    expect(await hit(p, 1050, 730)).toBe('h'); // the <b> inside #h selects #h
    expect(await hit(p, 1010, 910)).toBe('blk'); // the <p> without an id selects its parent
    expect(await hit(p, 1410, 305)).toBe('inner');
    expect(await hit(p, 50, 1000)).toBeNull(); // empty stage: only the scene and the background
    expect(await hit(p, 150, 650)).toBeNull(); // #wrap draws nothing itself and its content is hidden
    await p.evaluate(() => { document.getElementById('black')!.style.opacity = '1'; document.getElementById('a')!.style.opacity = '0.04'; });
    expect(await hit(p, 150, 150)).toBeNull(); // #a below the threshold; #black is a background
    await p.close();
  });

  it('follows the film: an element that has faded out is not selected (compiled ISSTA)', async () => {
    const p = await open(path.join(tmp, 'build/index.html'));
    const center = (id: string) => p.evaluate((id) => {
      const r = document.getElementById(id)!.getBoundingClientRect(), s = document.querySelector('.stage')!.getBoundingClientRect(), k = s.width / 1920;
      return [(r.left + r.width / 2 - s.left) / k, (r.top + r.height / 2 - s.top) / k] as const;
    }, id);
    await p.evaluate(() => (window as any).T.seek(5)); // hold 1: the title
    const [tx, ty] = await center('t-g');
    expect(await hit(p, tx, ty)).toBe('t-g');
    await p.evaluate(() => (window as any).T.seek(13.5)); // hold 2: the title is gone
    expect(await hit(p, tx, ty)).not.toBe('t-g');
    const [ex, ey] = await center('c1-eye');
    expect(await hit(p, ex, ey)).toBe('c1-eye');
    await p.evaluate(() => (window as any).T.seek(0)); // before #c1-eye comes in
    expect(await hit(p, ex, ey)).not.toBe('c1-eye');
    await p.close();
  });
});

describe('undrawn drawings and objects in the page flow', () => {
  it('an icon whose lines are not drawn yet does not cover what is under it', async () => {
    const p = await open(path.join(tmp, 'flow.html'));
    expect(await hit(p, 300, 300)).toBe('under');
    expect(await hit(p, 300, 200)).toBe('under');
    await p.evaluate(() => { document.getElementById('line')!.style.strokeDashoffset = '0'; }); // drawn now
    expect(await hit(p, 300, 300)).toBe('icon');
    expect(await hit(p, 300, 200)).toBe('icon'); // inside the drawing's box, off its line
    await p.evaluate(() => { document.getElementById('line')!.style.strokeDashoffset = '40'; }); // part drawn
    expect(await hit(p, 300, 200)).toBe('icon');
    await p.close();
  });

  it('dragging an object in the page flow moves it by a relative offset', async () => {
    const p = await open(path.join(tmp, 'flow.html'));
    const before = await p.evaluate(() => document.getElementById('flow2')!.getBoundingClientRect().top);
    const r = await p.evaluate(() => { const b = (window as any).SageCanvas.rectOf(document.getElementById('flow')); return [b.x + b.w / 2, b.y + b.h / 2]; });
    const from = await at(p, r[0]!, r[1]!);
    await p.evaluate(() => (window as any).SageCanvas.select('flow')); // the column is the group: the title is inside it
    await msgs(p);
    await drag(p, from, 40, 25, true);
    const m = (await msgs(p)).filter((x) => x.type === 'move');
    expect(m).toEqual([{ type: 'move', id: 'flow', left: 40, top: 25, position: 'relative' }]);
    expect(await p.evaluate(() => getComputedStyle(document.getElementById('flow')!).position)).toBe('relative');
    // the rest of the column stays where it was
    expect(await p.evaluate(() => document.getElementById('flow2')!.getBoundingClientRect().top)).toBe(before);
    // a second drag continues from the offset; the arrow keys too
    await drag(p, { x: from.x + 40, y: from.y + 25 }, 10, 0, true);
    expect((await msgs(p)).filter((x) => x.type === 'move')).toEqual([{ type: 'move', id: 'flow', left: 50, top: 25 }]);
    await p.evaluate(() => { (window as any).SageCanvas.select('flow2'); (window as any).SageCanvas.key('ArrowDown'); });
    await p.waitForTimeout(120);
    expect((await msgs(p)).filter((x) => x.type === 'move')).toEqual([{ type: 'move', id: 'flow2', left: 0, top: 1, position: 'relative' }]);
    await p.close();
  });
});

describe('text the film reveals word by word (compiled ISSTA title, B.words)', () => {
  const textMsgs = async (p: Page) => (await allMsgs(p)).filter((m) => m.type === 'text' || m.type === 'rebind');
  const wordsAnimated = (p: Page) => p.evaluate(() => {
    const ws = Array.from(document.querySelectorAll('#t-h .w'));
    const targets = new Set((window as any).T.anims.map((a: Animation) => (a.effect as KeyframeEffect).target));
    return ws.length > 0 && ws.every((w) => targets.has(w));
  });

  it('typing over the title splits it into words again and asks the host to reload the film', async () => {
    const p = await open(path.join(tmp, 'build/index.html'));
    await p.evaluate(() => (window as any).T.seek(5));
    expect(await wordsAnimated(p)).toBe(true);
    await p.evaluate(() => (window as any).SageCanvas.beginText('t-h', 'all'));
    await p.keyboard.type('Hello brave world');
    await p.evaluate(() => (window as any).SageCanvas.commitText());
    expect(await textMsgs(p)).toEqual([{ type: 'text', id: 't-h', html: '<span class="w">Hello </span><span class="w">brave </span><span class="w">world</span>', rebind: true }]);
    await p.close();
  });

  it('keeps formatting and line breaks around the words', async () => {
    const p = await open(path.join(tmp, 'build/index.html'));
    await p.evaluate(() => (window as any).T.seek(5));
    await p.evaluate(() => {
      const C = (window as any).SageCanvas;
      C.beginText('t-h', 'end');
      document.getElementById('t-h')!.innerHTML = 'Promises &amp; Perils: <b>Software Security</b><br>in the Age';
      C.commitText();
    });
    expect((await textMsgs(p))[0]!.html).toBe(
      '<span class="w">Promises </span><span class="w">&amp; </span><span class="w">Perils: </span><b><span class="w">Software </span><span class="w">Security</span></b><br><span class="w">in </span><span class="w">the </span><span class="w">Age</span>');
    await p.close();
  });

  it('leaving the text unchanged, or cancelling before typing, keeps the film\'s own words', async () => {
    const p = await open(path.join(tmp, 'build/index.html'));
    await p.evaluate(() => (window as any).T.seek(5));
    await p.evaluate(() => { const C = (window as any).SageCanvas; C.beginText('t-h', 'end'); C.commitText(); });
    await p.evaluate(() => { const C = (window as any).SageCanvas; C.beginText('t-h', 'end'); C.cancelText(); });
    expect(await textMsgs(p)).toEqual([]);
    expect(await wordsAnimated(p)).toBe(true);
    // cancelling after typing restores the text, and the host reloads to re-attach the words
    await p.evaluate(() => (window as any).SageCanvas.beginText('t-h', 'all'));
    await p.keyboard.type('x');
    await p.evaluate(() => (window as any).SageCanvas.cancelText());
    expect(await textMsgs(p)).toEqual([{ type: 'rebind' }]);
    await p.close();
  });

  it('text animated only as a whole is edited without a reload', async () => {
    const p = await open(path.join(tmp, 'build/index.html'));
    await p.evaluate(() => (window as any).T.seek(5));
    await p.evaluate(() => (window as any).SageCanvas.beginText('t-g', 'all'));
    await p.keyboard.type('A new subtitle');
    await p.evaluate(() => (window as any).SageCanvas.commitText());
    expect(await textMsgs(p)).toEqual([{ type: 'text', id: 't-g', html: 'A new subtitle' }]);
    await p.close();
  });
});

describe('selection, move and resize', () => {
  it('a click selects and reports the object; a stage click no longer advances the film', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    const pt = await at(p, 150, 150);
    await p.mouse.click(pt.x, pt.y);
    const [m, ...rest] = await msgs(p);
    expect(rest).toEqual([]);
    expect(sel(m)).toEqual({ type: 'select', id: 'a', tag: 'div', left: 100, top: 100, width: 200, height: 100, fontSize: 16, movable: true, editable: false, html: null, src: null, alt: null });
    expect(m!.rect).toEqual({ x: pt.x - 50, y: pt.y - 50, w: 200, h: 100 }); // client px (scale 1)
    expect(await p.evaluate(() => (window as any).__clicks)).toBe(0);
    const empty = await at(p, 50, 1000);
    await p.mouse.click(empty.x, empty.y);
    expect(await msgs(p)).toEqual([{ type: 'select', id: null }]);
    await p.close();
  });

  it('drag moves by the exact delta (no grid); smart guides snap within 5 screen px; Cmd for none', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    const from = await at(p, 150, 150);
    await drag(p, from, 37, 3);
    expect(await msgs(p)).toEqual([
      expect.objectContaining({ type: 'select', id: 'a' }),
      { type: 'move', id: 'a', left: 137, top: 103 }, // nothing within 5 px: exactly where it was dropped
    ]);
    expect(await style(p, 'a')).toMatchObject({ left: '137px', top: '103px' });

    const from2 = await at(p, 190, 150);
    await drag(p, from2, 260, -3); // right edge 137+200+260 = 597, 3 px from #b's left edge: snaps to it; top 103-3 = 100
    expect(await msgs(p)).toEqual([{ type: 'move', id: 'a', left: 400, top: 100 }]);

    const from3 = await at(p, 450, 150);
    await drag(p, from3, 230, 3); // edges 630/730/830: 20 px from #b's, so no snap
    expect(await msgs(p)).toEqual([{ type: 'move', id: 'a', left: 630, top: 103 }]);

    const from4 = await at(p, 700, 150);
    await drag(p, from4, -32, 0, true); // Cmd: left 598 stays, though #b's edge is 2 px away
    expect(await msgs(p)).toEqual([{ type: 'move', id: 'a', left: 598, top: 103 }]);
    await p.close();
  });

  it('noSnapKey picks the modifier that turns snapping off (Ctrl in the Linux app)', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.evaluate(() => { const C = (window as any).SageCanvas; C.disable(); C.enable({ post: (m: unknown) => (window as any).__msgs.push(m), nudgeDelay: 50, noSnapKey: 'ctrlKey' }); });
    await drag(p, await at(p, 150, 150), 37, 3);
    await msgs(p);
    const ctrlDrag = async (dx: number) => {
      await p.keyboard.down('Control');
      await drag(p, await at(p, 190, 150), dx, 0);
      await p.keyboard.up('Control');
    };
    await ctrlDrag(258); // right edge 595, 5 px from #b's left edge: Ctrl keeps it unsnapped
    expect(await msgs(p)).toEqual([{ type: 'move', id: 'a', left: 395, top: 103 }]);
    await drag(p, await at(p, 450, 150), 3, 0, true); // Meta no longer means "no snap": 398 snaps to 400
    expect(await msgs(p)).toEqual([{ type: 'move', id: 'a', left: 400, top: 103 }]);
    await p.close();
  });

  it('Shift keeps a drag to one axis; the HUD shows the position while dragging', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    const from = await at(p, 150, 150);
    await p.mouse.move(from.x, from.y);
    await p.mouse.down();
    await p.keyboard.down('Shift');
    await p.mouse.move(from.x + 40, from.y + 12, { steps: 3 });
    await p.mouse.move(from.x + 77, from.y + 21, { steps: 3 });
    const hud = await p.evaluate(() => { const n = document.querySelector('.sage-canvas-overlay .sc-hud') as HTMLElement; return [n.style.display, n.textContent]; });
    expect(hud).toEqual(['block', 'X 177   Y 100']);
    await p.mouse.up();
    await p.keyboard.up('Shift');
    expect((await msgs(p)).at(-1)).toEqual({ type: 'move', id: 'a', left: 177, top: 100 });
    expect(await p.evaluate(() => (document.querySelector('.sage-canvas-overlay .sc-hud') as HTMLElement).style.display)).toBe('none');
    await p.close();
  });

  it('shows a guide while snapping to an object', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    const from = await at(p, 150, 150);
    await p.mouse.move(from.x, from.y);
    await p.mouse.down();
    await p.mouse.move(from.x + 296, from.y, { steps: 4 }); // right edge 596 -> snaps to 600
    const guide = await p.evaluate(() => { const g = document.querySelector('.sage-canvas-overlay .sc-gx') as HTMLElement; return { display: g.style.display, left: g.style.left }; });
    expect(guide).toEqual({ display: 'block', left: '600px' });
    await p.mouse.up();
    expect((await msgs(p)).at(-1)).toEqual({ type: 'move', id: 'a', left: 400, top: 100 });
    expect(await p.evaluate(() => (document.querySelector('.sage-canvas-overlay .sc-gx') as HTMLElement).style.display)).toBe('none');
    await p.close();
  });

  it('converts screen deltas to stage px when the stage is scaled', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { width: 960, height: 540 });
    const from = await at(p, 150, 150);
    await drag(p, from, 20, 10, true); // 0.5 scale: 40, 20 stage px
    expect((await msgs(p)).at(-1)).toEqual({ type: 'move', id: 'a', left: 140, top: 120 });
    await p.close();
  });

  it('resize handles keep the opposite edges fixed', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    const pt = await at(p, 700, 500);
    await p.mouse.click(pt.x, pt.y);
    await msgs(p);
    await drag(p, await handle(p, 'se'), 40, 20); // no grid: right 940, bottom 620 exactly
    expect(await msgs(p)).toEqual([{ type: 'resize', id: 'b', left: 600, top: 400, width: 340, height: 220 }]);
    await drag(p, await handle(p, 'nw'), -27, -13, true); // left 573, top 387; right 940 and bottom 620 stay
    expect(await msgs(p)).toEqual([{ type: 'resize', id: 'b', left: 573, top: 387, width: 367, height: 233 }]);
    await drag(p, await handle(p, 'e'), -40, 25, true); // only the right edge moves
    expect(await msgs(p)).toEqual([{ type: 'resize', id: 'b', left: 573, top: 387, width: 327, height: 233 }]);
    await drag(p, await handle(p, 'n'), 30, 20, true); // only the top edge moves
    expect(await msgs(p)).toEqual([{ type: 'resize', id: 'b', left: 573, top: 407, width: 327, height: 213 }]);
    expect(await style(p, 'b')).toEqual({ left: '573px', top: '407px', width: '327px', height: '213px' });
    await p.close();
  });

  it('Shift on a corner keeps the aspect ratio; Option resizes about the centre; the HUD shows the size', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.evaluate(() => (window as any).SageCanvas.select('b')); // 300 x 200 at 600,400
    await msgs(p);
    await p.keyboard.down('Shift');
    await drag(p, await handle(p, 'se'), 60, 10, true); // width +20% leads: 360 x 240
    await p.keyboard.up('Shift');
    expect(await msgs(p)).toEqual([{ type: 'resize', id: 'b', left: 600, top: 400, width: 360, height: 240 }]);
    await p.keyboard.down('Alt');
    const se = await handle(p, 'se');
    await p.mouse.move(se.x, se.y);
    await p.mouse.down();
    await p.keyboard.down('Meta');
    await p.mouse.move(se.x + 10, se.y + 5, { steps: 3 });
    await p.mouse.move(se.x + 20, se.y + 10, { steps: 3 }); // both sides move: 400 x 260 about the centre (780, 520)
    expect(await p.evaluate(() => document.querySelector('.sage-canvas-overlay .sc-hud')!.textContent)).toBe('W 400   H 260');
    await p.mouse.up();
    await p.keyboard.up('Meta');
    await p.keyboard.up('Alt');
    expect(await msgs(p)).toEqual([{ type: 'resize', id: 'b', left: 580, top: 390, width: 400, height: 260 }]);
    await p.close();
  });

  it('draws a 1 px outline and small handles with larger hit zones, and a hover outline', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { width: 960, height: 540 }); // stage at 0.5
    await p.evaluate(() => (window as any).SageCanvas.select('b'));
    const chrome = await p.evaluate(() => {
      const box = document.querySelector('.sage-canvas-overlay .sc-box')!, h = document.querySelector('.sage-canvas-overlay .sc-h[data-h="se"]')!;
      const dot = getComputedStyle(h, '::after');
      return { line: parseFloat(getComputedStyle(box).outlineWidth) * 0.5, zone: h.getBoundingClientRect().width, dot: parseFloat(dot.width) * 0.5 };
    });
    expect(chrome).toEqual({ line: 1, zone: 14, dot: 7 }); // screen px
    const pt = await at(p, 150, 150);
    await p.mouse.move(pt.x, pt.y);
    await p.waitForTimeout(50);
    const hover = () => p.evaluate(() => { const n = document.querySelector('.sage-canvas-overlay .sc-hover') as HTMLElement; return [n.style.display, n.style.left, n.style.width]; });
    expect(await hover()).toEqual(['block', '100px', '200px']); // #a, which a click would select
    const ob = await at(p, 700, 500);
    await p.mouse.move(ob.x, ob.y);
    await p.waitForTimeout(50);
    expect((await hover())[0]).toBe('none'); // over the selection itself
    await p.close();
  });

  it('reports where the selection moved on screen (the host floats its format bar there)', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.mouse.click(...Object.values(await at(p, 150, 150)) as [number, number]);
    await allMsgs(p);
    await drag(p, await at(p, 150, 150), 50, 0, true);
    const rects = (await allMsgs(p)).filter((m) => m.type === 'rect');
    expect(rects.length).toBeGreaterThan(0);
    expect(rects.at(-1)).toMatchObject({ id: 'a', rect: { w: 200, h: 100 } });
    await p.close();
  });

  it('inline elements are selected but not moved; a click without a drag sends no move', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await drag(p, await at(p, 1410, 305), 50, 50);
    const m = await msgs(p);
    expect(m.map(sel)).toEqual([{ type: 'select', id: 'inner', tag: 'span', left: 0, top: 0, width: expect.any(Number), height: expect.any(Number), fontSize: 16, movable: false, editable: true, html: 'static child', src: null, alt: null }]);
    expect(m[0]!.text).toEqual({ bold: false, italic: false, underline: false, color: expect.stringMatching(/^#[0-9a-f]{6}$/), align: expect.any(String), family: expect.any(String) });
    const pt = await at(p, 150, 150);
    await p.mouse.click(pt.x, pt.y);
    expect((await msgs(p)).map((m) => m.type)).toEqual(['select']);
    await p.close();
  });
});

describe('drill-down (Keynote groups)', () => {
  const T = [1520, 525] as const, D = [1520, 575] as const, BG = [1520, 680] as const; // title, description, card background
  const click = async (p: Page, pt: readonly [number, number]) => { const c = await at(p, ...pt); await p.mouse.click(c.x, c.y); await p.waitForTimeout(350); };
  const current = (p: Page) => p.evaluate(() => (window as any).SageCanvas.selection());

  it('a click selects the card; a click on it goes to the title; a click on the title edits it', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    expect(await hit(p, ...T)).toBe('card');
    expect(await p.evaluate(([x, y]) => (window as any).SageCanvas.chainAt(x, y).map((e: Element) => (window as any).SageCanvas.keyOf(e)), T)).toEqual(['card', 'card>div.ttl']);
    await click(p, T);
    expect(await current(p)).toBe('card');
    await click(p, T);
    expect(await current(p)).toBe('card>div.ttl');
    const m = (await msgs(p)).at(-1)!;
    expect(sel(m)).toMatchObject({ type: 'select', id: 'card>div.ttl', tag: 'div', editable: true, html: 'Card title', movable: true });
    await click(p, T);
    expect(await p.evaluate(() => document.querySelector('#card .ttl')!.getAttribute('contenteditable'))).toBe('true');
    await p.keyboard.type('!'); // at the click point
    await p.keyboard.press('Escape');
    const texts = (await msgs(p)).filter((x) => x.type === 'text');
    expect(texts.map((x) => [x.id, String(x.html).replace('!', '')])).toEqual([['card>div.ttl', 'Card title']]);
    expect(texts[0]!.html).not.toBe('Card title!'); // the caret went where the click was, not to the end
    await p.close();
  });

  it('inside the card a click on a sibling selects the sibling; Escape goes up, then deselects', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.evaluate(() => (window as any).SageCanvas.select('card>div.ttl'));
    await click(p, D);
    expect(await current(p)).toBe('card>div.dsc');
    await click(p, BG); // the card's own background: back to the card
    expect(await current(p)).toBe('card');
    await p.evaluate(() => (window as any).SageCanvas.select('card>div.dsc'));
    await p.keyboard.press('Escape');
    expect(await current(p)).toBe('card');
    await p.keyboard.press('Escape');
    expect(await current(p)).toBeNull();
    await p.close();
  });

  it('a double-click goes straight to the deepest text with the caret', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    const c = await at(p, 1545, 575); // on "Card" in the description
    await p.mouse.dblclick(c.x, c.y);
    expect(await current(p)).toBe('card>div.dsc');
    expect(await p.evaluate(() => getSelection()!.toString().trim())).toBe('Card');
    await p.close();
  });

  it('adopt() gives the element the id the edit assigned, and the selection follows', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.evaluate(() => (window as any).SageCanvas.select('card>div.ttl'));
    expect(await p.evaluate(() => (window as any).SageCanvas.adopt('card>div.ttl', 'card-ttl'))).toBe(true);
    expect(await current(p)).toBe('card-ttl');
    expect(await p.evaluate(() => document.querySelector('#card .ttl')!.id)).toBe('card-ttl');
    expect(await p.evaluate(() => (window as any).SageCanvas.keyOf(document.querySelector('#card .dsc')))).toBe('card>div.dsc');
    await p.close();
  });
});

describe('in-place text, without any mode', () => {
  const H = [1050, 730] as const; // a point on #h's "Hello"
  const editing = (p: Page, id = 'h') => p.evaluate((id) => document.getElementById(id)!.getAttribute('contenteditable'), id);

  it('a click selects the text object; a second click puts the caret in it', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    const pt = await at(p, ...H);
    await p.mouse.click(pt.x, pt.y);
    expect(await editing(p)).toBeNull();
    expect((await allMsgs(p)).map((m) => m.type)).toEqual(['select']);
    await p.waitForTimeout(400); // not a double-click
    await p.mouse.click(pt.x, pt.y);
    expect(await editing(p)).toBe('true');
    expect((await allMsgs(p)).map((m) => [m.type, m.id])).toEqual([['editing', 'h'], ['format', 'h']]);
    expect(await p.evaluate(() => getSelection()!.isCollapsed)).toBe(true); // a caret, not a selection
    await p.close();
  });

  it('while editing, a drag selects text (even under a transparent full-stage layer); it never moves the object', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    const pt = await at(p, ...H);
    await p.mouse.click(pt.x, pt.y);
    await p.waitForTimeout(400);
    await p.mouse.click(pt.x, pt.y);
    expect(await editing(p)).toBe('true');
    await allMsgs(p);
    const from = await at(p, 1002, 730), to = await at(p, 1250, 730); // from before "Hello" into "bold"
    await p.mouse.move(from.x, from.y);
    await p.mouse.down();
    await p.mouse.move((from.x + to.x) / 2, to.y, { steps: 4 });
    await p.mouse.move(to.x, to.y, { steps: 4 });
    await p.mouse.up();
    const text = await p.evaluate(() => getSelection()!.toString());
    expect(text.startsWith('Hello')).toBe(true);
    expect(text.length).toBeGreaterThan(6);
    expect(await editing(p)).toBe('true'); // still editing
    expect(await style(p, 'h')).toMatchObject({ left: '1000px', top: '700px' }); // not moved
    expect((await msgs(p)).filter((m) => m.type === 'move')).toEqual([]);
    // Shift-click extends the selection to the end of "world".
    const end = await p.evaluate(() => { const b = document.getElementById('h')!.getBoundingClientRect(); return { x: b.right - 2, y: b.top + b.height / 2 }; });
    await p.keyboard.down('Shift');
    await p.mouse.click(end.x, end.y);
    await p.keyboard.up('Shift');
    expect(await p.evaluate(() => getSelection()!.toString())).toBe('Hello bold world');
    // Dragging backwards from the end selects too.
    await p.waitForTimeout(400);
    await p.mouse.move(end.x, end.y);
    await p.mouse.down();
    await p.mouse.move(to.x, to.y, { steps: 4 });
    await p.mouse.up();
    expect((await p.evaluate(() => getSelection()!.toString())).length).toBeGreaterThan(2);
    await p.close();
  });

  it('a press outside the edited text still commits it and selects what is there', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    const pt = await at(p, ...H);
    await p.mouse.click(pt.x, pt.y);
    await p.waitForTimeout(400);
    await p.mouse.click(pt.x, pt.y);
    expect(await editing(p)).toBe('true');
    const b = await at(p, 700, 500);
    await p.mouse.click(b.x, b.y);
    expect(await editing(p)).toBeNull();
    expect(await p.evaluate(() => (window as any).SageCanvas.selection())).toBe('b');
    await p.close();
  });

  it('typing with a text object selected starts editing with that character; Enter commits, keeping inline tags', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.mouse.click(...Object.values(await at(p, ...H)) as [number, number]);
    await p.keyboard.type('! again');
    expect(await editing(p)).toBe('true');
    await p.keyboard.press('Enter');
    expect((await msgs(p)).at(-1)).toEqual({ type: 'text', id: 'h', html: 'Hello <b>bold</b> world! again' });
    expect(await editing(p)).toBeNull();
    expect(await p.evaluate(() => (window as any).SageCanvas.selection())).toBe('h');
    await p.close();
  });

  it('Escape commits and leaves the text with the object still selected; Escape again deselects', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.mouse.click(...Object.values(await at(p, ...H)) as [number, number]);
    await p.keyboard.type('X');
    await allMsgs(p);
    await p.keyboard.press('Escape');
    expect(await allMsgs(p)).toEqual([{ type: 'editing', id: null }, { type: 'text', id: 'h', html: 'Hello <b>bold</b> worldX' }]);
    expect(await editing(p)).toBeNull();
    expect(await p.evaluate(() => (window as any).SageCanvas.selection())).toBe('h');
    await p.keyboard.press('Escape');
    expect(await msgs(p)).toEqual([{ type: 'select', id: null }]);
    await p.close();
  });

  it('a double-click edits with the word selected; a click elsewhere commits; an unchanged edit sends nothing', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    const pt = await at(p, ...H);
    await p.mouse.dblclick(pt.x, pt.y);
    expect(await editing(p)).toBe('true');
    expect(await p.evaluate(() => getSelection()!.toString().trim())).toBe('Hello');
    await p.keyboard.type('Howdy');
    const empty = await at(p, 50, 1000);
    await p.mouse.click(empty.x, empty.y);
    expect((await msgs(p)).slice(-2)).toEqual([{ type: 'text', id: 'h', html: 'Howdy <b>bold</b> world' }, { type: 'select', id: null }]);
    await p.mouse.dblclick(pt.x, pt.y);
    await p.keyboard.press('Escape');
    expect((await msgs(p)).filter((m) => m.type === 'text')).toEqual([]);
    await p.close();
  });

  it('pasting inserts plain text only; Shift-Enter is a line break', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.evaluate(() => { (window as any).SageCanvas.select('h'); (window as any).SageCanvas.beginText('h', 'end'); });
    await p.evaluate(() => {
      const dt = new DataTransfer(); dt.setData('text/html', '<div style="color:red">big</div>'); dt.setData('text/plain', 'pasted\nlines');
      document.getElementById('h')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await p.keyboard.press('Shift+Enter');
    await p.keyboard.type('x');
    await p.keyboard.press('Escape');
    expect((await msgs(p)).at(-1)).toEqual({ type: 'text', id: 'h', html: 'Hello <b>bold</b> worldpasted lines<br>x' });
    await p.close();
  });

  it('refuses elements with block children; a double-click edits the block without an id inside', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.evaluate(() => (window as any).SageCanvas.beginText('blk', 'end'));
    expect((await msgs(p)).at(-1)).toEqual({ type: 'refused', id: 'blk', reason: 'block-children' });
    expect(await p.evaluate(() => document.getElementById('blk')!.hasAttribute('contenteditable'))).toBe(false);
    const pt = await at(p, 1010, 910);
    await p.mouse.dblclick(pt.x, pt.y);
    await p.keyboard.type('X');
    await p.keyboard.press('Escape');
    expect((await msgs(p)).filter((m) => m.type === 'text')).toEqual([{ type: 'text', id: 'blk>p', html: 'X child' }]); // the double-click selected the word
    await p.close();
  });

  it('edits real scene text in the compiled fixture', async () => {
    const p = await open(path.join(tmp, 'build/index.html'));
    await p.evaluate(() => (window as any).T.seek(13.5));
    const r = await p.evaluate(() => { const b = document.getElementById('c1-eye')!.getBoundingClientRect(); return { x: b.left + 20, y: b.top + b.height / 2 }; });
    await p.mouse.click(r.x, r.y);
    await p.keyboard.type(', and counting');
    await p.keyboard.press('Escape');
    expect((await msgs(p)).at(-1)).toEqual({ type: 'text', id: 'c1-eye', html: 'Fifteen years of automated program repair, and counting' });
    await p.close();
  });
});

describe('the format bar\'s commands', () => {
  /** Edits #p ("plain words here") with "words" selected. */
  async function selectWords(p: Page) {
    await p.evaluate(() => {
      const C = (window as any).SageCanvas; C.select('p'); C.beginText('p', 'end');
      const t = document.getElementById('p')!.firstChild!;
      const r = document.createRange(); r.setStart(t, 6); r.setEnd(t, 11);
      getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
    });
  }
  const format = (p: Page, cmd: string, value?: unknown) => p.evaluate(([c, v]) => (window as any).SageCanvas.format(c, v), [cmd, value] as const);

  it('bold, italic, underline and color apply to the selected range inline, committed with the text', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await selectWords(p);
    expect(await format(p, 'bold')).toBe('inline');
    expect((await allMsgs(p)).filter((m) => m.type === 'format').at(-1)).toMatchObject({ id: 'p', bold: true, range: true });
    expect(await format(p, 'color', '#ff2d78')).toBe('inline');
    await p.keyboard.press('Escape');
    expect((await msgs(p)).at(-1)).toEqual({ type: 'text', id: 'p', html: 'plain <b><span style="color:#ff2d78">words</span></b> here' });
    await p.close();
  });

  it('Cmd-B/I/U do the same from the keyboard; a bold heading\'s range is unbolded', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await selectWords(p);
    await p.keyboard.press('Meta+i');
    await p.keyboard.press('Meta+u');
    await p.keyboard.press('Escape');
    expect((await msgs(p)).at(-1)).toEqual({ type: 'text', id: 'p', html: 'plain <i><u>words</u></i> here' });
    await p.evaluate(() => {
      const C = (window as any).SageCanvas; C.select('h'); C.beginText('h', 'end');
      const t = document.getElementById('h')!.lastChild!; // " world" in a bold h1
      const r = document.createRange(); r.setStart(t, 1); r.setEnd(t, 6);
      getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
    });
    await p.keyboard.press('Meta+b');
    await p.keyboard.press('Escape');
    expect((await msgs(p)).at(-1)).toEqual({ type: 'text', id: 'h', html: 'Hello <b>bold</b> <span style="font-weight:normal">world</span>' });
    await p.close();
  });

  it('without a range they change the whole element (setStyle), toggling against what it shows', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.evaluate(() => (window as any).SageCanvas.select('h'));
    await msgs(p);
    expect(await format(p, 'bold')).toBe('element'); // an h1 is bold by default: unbold it
    expect(await msgs(p)).toEqual([{ type: 'style', id: 'h', style: { fontWeight: '400' } }]);
    await format(p, 'bold'); // back: the stylesheet's bold is enough, drop the inline value
    expect(await msgs(p)).toEqual([{ type: 'style', id: 'h', style: { fontWeight: null } }]);
    await format(p, 'italic');
    await format(p, 'underline');
    await format(p, 'color', '#00ff00');
    await format(p, 'align', 'center');
    await format(p, 'fontSize', 72);
    await format(p, 'fontFamily', '"Inter Tight", sans-serif');
    expect((await msgs(p)).map((m) => m.style)).toEqual([
      { fontStyle: 'italic' }, { textDecoration: 'underline' }, { color: '#00ff00' }, { textAlign: 'center' }, { fontSize: 72 }, { fontFamily: '"Inter Tight", sans-serif' },
    ]);
    const s = await p.evaluate(() => { const st = getComputedStyle(document.getElementById('h')!); return [st.fontStyle, st.textAlign, st.fontSize, st.color]; });
    expect(s).toEqual(['italic', 'center', '72px', 'rgb(0, 255, 0)']); // applied at once, before the rebuild
    // a caret without a range: the whole element too (the host commits the text first)
    await p.evaluate(() => (window as any).SageCanvas.beginText('h', 'end'));
    expect(await format(p, 'bold')).toBe('element');
    await p.close();
  });

  it('takeText ends editing and hands the host the text instead of posting it', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.evaluate(() => (window as any).SageCanvas.select('h'));
    await p.keyboard.type('!');
    await msgs(p);
    expect(await p.evaluate(() => (window as any).SageCanvas.takeText())).toEqual({ type: 'text', id: 'h', html: 'Hello <b>bold</b> world!' });
    expect(await msgs(p)).toEqual([]);
    expect(await p.evaluate(() => (window as any).SageCanvas.takeText())).toBeNull();
    await p.close();
  });
});

describe('playback', () => {
  it('playing hides the overlay and gives clicks and keys to the engine; pausing brings it back at the new time', async () => {
    const p = await open(path.join(tmp, 'build/index.html'));
    await p.evaluate(() => (window as any).T.seek(13.5)); // hold 2: #c1-eye shows
    await p.evaluate(() => (window as any).SageCanvas.select('c1-eye'));
    await p.keyboard.type('!'); // editing #c1-eye
    await msgs(p);
    const overlay = () => p.evaluate(() => ({
      shown: (document.querySelector('.sage-canvas-overlay') as HTMLElement).style.display !== 'none',
      suspended: (window as any).SageCanvas.suspended, on: document.querySelector('.film')!.classList.contains('sage-canvas-on'),
    }));
    await p.evaluate(() => (window as any).T.play());
    expect(await overlay()).toEqual({ shown: false, suspended: true, on: false });
    expect(await msgs(p)).toEqual([{ type: 'text', id: 'c1-eye', html: 'Fifteen years of automated program repair!' }, { type: 'playing', playing: true }]); // committed on play; the host told at once
    expect(await p.evaluate(() => (window as any).SageCanvas.key('ArrowRight', {}))).toBe(false); // the transport's
    await p.evaluate(() => (window as any).T.pause());
    expect(await overlay()).toEqual({ shown: true, suspended: false, on: true });
    await p.waitForTimeout(50);
    expect((await msgs(p)).map((m) => [m.type, m.id ?? m.playing])).toEqual([['playing', false], ['select', 'c1-eye']]); // stopped, then the state at the new time
    expect(await p.evaluate(() => (window as any).SageCanvas.selection())).toBe('c1-eye');
    await p.evaluate(() => (window as any).T.seek(0)); // scrubbed to before #c1-eye comes in
    await p.waitForTimeout(50);
    expect(await msgs(p)).toEqual([{ type: 'select', id: null }]);
    await p.close();
  });

  it('Space plays the film unless the caret is in text', async () => {
    const p = await open(path.join(tmp, 'build/index.html'));
    await p.evaluate(() => (window as any).T.seek(13.5));
    await p.evaluate(() => (window as any).SageCanvas.select('c1-eye'));
    await p.keyboard.press('Space');
    expect(await p.evaluate(() => (window as any).T.playing)).toBe(true);
    await p.evaluate(() => (window as any).T.seek(13.5));
    await p.evaluate(() => (window as any).SageCanvas.beginText('c1-eye', 'end'));
    await p.keyboard.press('Space');
    expect(await p.evaluate(() => [(window as any).T.playing, document.getElementById('c1-eye')!.textContent!.replace(/\u00a0/g, ' ')])).toEqual([false, 'Fifteen years of automated program repair ']);
    await p.close();
  });
});

describe('keyboard-only operation', () => {
  it('Tab selects, arrows nudge (one settled move), Enter edits text, Escape deselects', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.keyboard.press('Tab');
    expect((await msgs(p)).map((m) => [m.type, m.id])).toEqual([['select', 'a']]);
    // A slow CI runner can leave more than the page's 50 ms between key presses, which would
    // settle the burst early: widen the window for the burst, then restore it.
    await p.evaluate(() => { (window as any).SageCanvas.opts.nudgeDelay = 1000; });
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight');
    await p.keyboard.press('Shift+ArrowDown');
    await p.keyboard.press('Shift+ArrowDown');
    await p.keyboard.press('ArrowLeft');
    await p.waitForTimeout(1200);
    await p.evaluate(() => { (window as any).SageCanvas.opts.nudgeDelay = 50; });
    expect(await msgs(p)).toEqual([{ type: 'move', id: 'a', left: 102, top: 120 }]);
    expect(await style(p, 'a')).toMatchObject({ left: '102px', top: '120px' });

    await p.keyboard.press('Tab'); // b
    await p.keyboard.press('Tab'); // h (#ghost is invisible)
    expect((await msgs(p)).map((m) => m.id)).toEqual(['b', 'h']);
    await p.keyboard.press('Enter');
    await p.keyboard.press('ArrowRight');
    await p.keyboard.type('!');
    await p.keyboard.press('Enter');
    expect(await msgs(p)).toEqual([{ type: 'text', id: 'h', html: 'Hello <b>bold</b> world!' }]);
    await p.keyboard.press('Escape');
    expect(await msgs(p)).toEqual([{ type: 'select', id: null }]);
    await p.keyboard.press('Shift+Tab');
    expect((await msgs(p)).map((m) => m.id)).toEqual(['inner']);
    await p.close();
  });

  it('keys forwarded by the host go through key(); unhandled ones return false', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    expect(await p.evaluate(() => (window as any).SageCanvas.key('ArrowRight', {}))).toBe(false); // nothing selected
    await p.evaluate(() => (window as any).SageCanvas.select('b'));
    expect(await p.evaluate(() => (window as any).SageCanvas.key('ArrowRight', { shift: true }))).toBe(true);
    await p.waitForTimeout(150);
    expect((await msgs(p)).at(-1)).toEqual({ type: 'move', id: 'b', left: 610, top: 400 });
    await p.evaluate(() => (window as any).SageCanvas.select('inner')); // static: arrows stay the transport's
    expect(await p.evaluate(() => (window as any).SageCanvas.key('ArrowRight', {}))).toBe(false);
    // a silent select (restoring the selection after a reload) posts nothing
    await msgs(p);
    await p.evaluate(() => (window as any).SageCanvas.select('a', { silent: true }));
    expect(await msgs(p)).toEqual([]);
    await p.evaluate(() => (window as any).SageCanvas.disable());
    expect(await p.evaluate(() => !!document.querySelector('.sage-canvas-overlay'))).toBe(false);
    await p.close();
  });
});

describe('building (opts.build)', () => {
  const H = [1050, 730] as const; // a point on #h's "Hello"
  it('posts delete for the selection on Delete and Backspace', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => (window as any).SageCanvas.select('b'));
    await msgs(p);
    await p.keyboard.press('Delete');
    expect(await msgs(p)).toEqual([{ type: 'delete', id: 'b' }, { type: 'select', id: null }]);
    await p.keyboard.press('Backspace'); // the selection went with the delete
    expect(await msgs(p)).toEqual([]);
    await p.evaluate(() => (window as any).SageCanvas.select('b'));
    await msgs(p);
    await p.keyboard.press('Backspace');
    expect(await msgs(p)).toEqual([{ type: 'delete', id: 'b' }, { type: 'select', id: null }]);
    await p.keyboard.press('Control+Backspace'); // Ctrl keys stay the app's
    expect(await msgs(p)).toEqual([]);
    await p.evaluate(() => (window as any).SageCanvas.select(null));
    await msgs(p);
    await p.keyboard.press('Delete'); // nothing selected
    expect(await msgs(p)).toEqual([]);
    await p.close();
  });

  it('posts a pending nudge before the delete, never after it', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => (window as any).SageCanvas.select('b'));
    await msgs(p);
    await p.keyboard.press('ArrowRight');
    await p.keyboard.press('Delete');
    await p.waitForTimeout(120); // past nudgeDelay
    const m = await msgs(p);
    expect(m.map((x) => x.type)).toEqual(['move', 'delete', 'select']);
    expect(m[1]).toEqual({ type: 'delete', id: 'b' });
    await p.close();
  });

  it('ignores Delete while dragging and on key repeat', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => (window as any).SageCanvas.select('b'));
    await msgs(p);
    const r = await p.evaluate(() => { const b = document.getElementById('b')!.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
    await p.mouse.move(r.x, r.y);
    await p.mouse.down();
    await p.mouse.move(r.x + 40, r.y, { steps: 3 });
    await p.keyboard.press('Delete');
    await p.mouse.up();
    expect((await msgs(p)).map((x) => x.type)).not.toContain('delete');
    await p.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', repeat: true, cancelable: true })));
    expect(await msgs(p)).toEqual([]);
    await p.close();
  });

  it('deletes a character while editing', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.mouse.click(...Object.values(await at(p, ...H)) as [number, number]);
    await p.keyboard.type('X');
    await p.keyboard.press('Backspace');
    await p.keyboard.press('Backspace');
    await p.keyboard.press('Enter');
    expect((await msgs(p)).at(-1)).toEqual({ type: 'text', id: 'h', html: 'Hello <b>bold</b> worl' });
    await p.close();
  });

  it('posts nothing without opts.build', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.evaluate(() => (window as any).SageCanvas.select('b'));
    await msgs(p);
    await p.keyboard.press('Delete');
    await p.keyboard.press('Backspace');
    expect(await msgs(p)).toEqual([]);
    await p.close();
  });
});

describe('multi-selection (opts.build)', () => {
  const C = (p: Page, fn: string, ...args: unknown[]) => p.evaluate(([fn, args]) => (window as any).SageCanvas[fn as string](...(args as unknown[])), [fn, args] as const);
  const ids = (m: Msg | undefined) => m && { type: m.type, id: m.id, ids: m.ids };
  async function click(p: Page, x: number, y: number, key?: string) {
    const c = await at(p, x, y);
    if (key) await p.keyboard.down(key);
    await p.mouse.click(c.x, c.y);
    if (key) await p.keyboard.up(key);
  }

  it('toggles objects in and out of the set with Shift or Ctrl-click', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await click(p, 150, 150);
    expect(ids((await msgs(p))[0])).toEqual({ type: 'select', id: 'a', ids: ['a'] });
    await click(p, 700, 500, 'Shift');
    const m = await msgs(p);
    expect(m.map(ids)).toEqual([{ type: 'selection', id: 'b', ids: ['a', 'b'] }]);
    expect(m[0]?.items).toEqual([
      { id: 'a', left: 100, top: 100, width: 200, height: 100, movable: true },
      { id: 'b', left: 600, top: 400, width: 300, height: 200, movable: true },
    ]);
    await click(p, 150, 150, 'Shift'); // out again: one object left, a plain select
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'select', id: 'b', ids: ['b'] }]);
    await click(p, 150, 150, 'Control');
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'selection', id: 'a', ids: ['b', 'a'] }]);
    expect(await C(p, 'selection')).toBe('a'); // the primary
    await click(p, 1050, 730); // a plain click starts over
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'select', id: 'h', ids: ['h'] }]);
    expect(await C(p, 'items')).toHaveLength(1);
    await p.keyboard.down('Shift'); // a Shift-drag still selects and moves, on one axis
    await drag(p, await at(p, 700, 500), 100, 10);
    await p.keyboard.up('Shift');
    expect((await msgs(p)).map((x) => [x.type, x.id, x.left, x.top])).toEqual([['select', 'b', 600, 400], ['move', 'b', 700, 400]]);
    await p.close();
  });

  it('maps an address to its id\'d ancestor; a set never holds addresses', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    const ttl = await p.evaluate(() => (window as any).SageCanvas.keyOf(document.querySelector('#card .ttl')));
    expect(ttl).toContain('>');
    await C(p, 'select', 'a');
    await msgs(p);
    expect(ids(await C(p, 'toggle', ttl))).toEqual({ type: 'selection', id: 'card', ids: ['a', 'card'] });
    await C(p, 'select', ttl); // an addressed single selection joins the set as its ancestor
    await msgs(p);
    expect(ids(await C(p, 'toggle', 'b'))).toEqual({ type: 'selection', id: 'b', ids: ['card', 'b'] });
    expect(ids(await C(p, 'selectMany', [ttl, 'a', 'missing']))).toEqual({ type: 'selection', id: 'card', ids: ['card', 'a'] });
    await p.close();
  });

  it('replaces members inside an added ancestor and refuses one inside a member', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { document.querySelector('#card .ttl')!.id = 'ttl'; });
    await C(p, 'selectMany', ['a', 'ttl']);
    await msgs(p);
    expect(ids(await C(p, 'toggle', 'card'))).toEqual({ type: 'selection', id: 'card', ids: ['a', 'card'] });
    expect(await C(p, 'toggle', 'ttl')).toBeNull(); // #card already covers it
    expect(ids(await C(p, 'selectMany', ['ttl', 'b', 'card']))).toEqual({ type: 'selection', id: 'card', ids: ['b', 'card'] }); // card took the first key's place
    expect((await msgs(p)).map((x) => x.type)).toEqual(['selection', 'selection']);
    await p.close();
  });

  it('restores a set silently with selectMany and reports it through items()', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    const m = await C(p, 'selectMany', ['b', 'a'], { silent: true });
    expect(ids(m)).toEqual({ type: 'selection', id: 'b', ids: ['b', 'a'] });
    expect(await msgs(p)).toEqual([]);
    expect(await C(p, 'selection')).toBe('b');
    expect((await C(p, 'items')).map((i: { id: string }) => i.id)).toEqual(['b', 'a']);
    await C(p, 'selectMany', [], { silent: true });
    expect(await C(p, 'items')).toEqual([]);
    expect(await msgs(p)).toEqual([]);
    await p.close();
  });

  it('forgets the set on disable and drops members gone from the DOM', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['a', 'b'], { silent: true });
    await p.evaluate(() => {
      const w = window as any;
      w.SageCanvas.disable();
      w.SageCanvas.enable({ build: true, post: (m: unknown) => w.__msgs.push(m) });
    });
    expect(await C(p, 'items')).toEqual([]);
    expect(ids(await C(p, 'toggle', 'b'))).toEqual({ type: 'select', id: 'b', ids: ['b'] });
    await C(p, 'selectMany', ['a', 'b'], { silent: true });
    await p.evaluate(() => document.getElementById('b')!.remove());
    expect(ids(await C(p, 'toggle', 'h'))).toEqual({ type: 'selection', id: 'h', ids: ['a', 'h'] });
    await p.close();
  });

  it('drops a named object that does not show instead of taking its container', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { const t = document.querySelector<HTMLElement>('#card .ttl')!; t.id = 'ttl'; t.style.opacity = '0'; });
    expect(ids(await C(p, 'selectMany', ['ttl', 'b']))).toEqual({ type: 'select', id: 'b', ids: ['b'] });
    await expect(C(p, 'selectMany', [1, 'a'])).rejects.toThrow('selectMany: ids must be an array of strings');
    await p.close();
  });

  it('revalidates every member: a hidden one leaves the set, the rest stay', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['a', 'b'], { silent: true });
    await p.evaluate(() => { document.getElementById('b')!.style.opacity = '0'; });
    await C(p, 'revalidate');
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'select', id: 'a', ids: ['a'] }]);
    await p.evaluate(() => { document.getElementById('b')!.style.opacity = '1'; });
    await C(p, 'selectMany', ['a', 'b', 'h'], { silent: true });
    await p.evaluate(() => { document.getElementById('a')!.style.opacity = '0'; }); // the primary
    await C(p, 'revalidate');
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'selection', id: 'b', ids: ['b', 'h'] }]);
    await C(p, 'revalidate'); // nothing changed: no message
    expect(await msgs(p)).toEqual([]);
    await p.close();
  });

  it('keeps a drilled-in address when Shift-clicking inside the same object', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'select', 'card>div.ttl');
    await msgs(p);
    expect(await C(p, 'toggle', 'card>div.dsc')).toBeNull();
    expect(await C(p, 'toggle', 'card>div.ttl')).toBeNull();
    expect(await C(p, 'selection')).toBe('card>div.ttl');
    expect(await msgs(p)).toEqual([]);
    await p.close();
  });

  /** The shown member outlines, the selection box and the shown handles, in stage px. */
  const chrome = (p: Page) => p.evaluate(() => {
    const o = document.querySelector('.sage-canvas-overlay')!;
    const shown = (s: string) => Array.from(o.querySelectorAll<HTMLElement>(s)).filter((n) => n.style.display !== 'none');
    const px = (n: HTMLElement) => [n.style.left, n.style.top, n.style.width, n.style.height].map((v) => Math.round(parseFloat(v)));
    return { m: shown('.sc-m').map(px), box: shown('.sc-box').map(px), h: shown('.sc-h').map((n) => n.dataset.h + ' ' + px(n).slice(0, 2).join(',')) };
  });

  it('outlines each member and puts handles on the union box only when every member moves', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['a', 'b']);
    const c = await chrome(p);
    expect(c.m).toEqual([[100, 100, 200, 100], [600, 400, 300, 200]]);
    expect(c.box).toEqual([[100, 100, 800, 500]]);
    expect(c.h).toContain('nw 100,100');
    expect(c.h).toContain('se 900,600');
    expect(c.h).toHaveLength(8);
    await C(p, 'selectMany', ['a', 'inner']); // a span inside a line of text does not move
    const c2 = await chrome(p);
    expect(c2.m).toHaveLength(2);
    expect(c2.h).toEqual([]);
    await C(p, 'select', 'a'); // a single selection has no member outlines
    const c3 = await chrome(p);
    expect(c3.m).toEqual([]);
    expect(c3.box).toEqual([[100, 100, 200, 100]]);
    expect(c3.h).toHaveLength(8);
    await p.close();
  });

  it('clears the set with Escape and collapses it to the primary with Tab', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['a', 'b']);
    await msgs(p);
    await p.keyboard.press('Escape');
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'select', id: null, ids: undefined }]);
    expect(await C(p, 'items')).toEqual([]);
    expect((await chrome(p)).m).toEqual([]);
    await C(p, 'selectMany', ['b', 'a', 'h']);
    await msgs(p);
    await p.keyboard.press('Tab');
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'select', id: 'b', ids: ['b'] }]);
    expect((await C(p, 'items')).map((i: { id: string }) => i.id)).toEqual(['b']);
    expect((await chrome(p)).m).toEqual([]);
    await p.close();
  });

  it('collapses the set to the primary when its text is edited', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['h', 'a']);
    await p.keyboard.press('Enter');
    const c = await chrome(p);
    expect(c.m).toEqual([]);
    expect(c.box).toHaveLength(1);
    expect(c.box[0]!.slice(0, 2)).toEqual([1000, 700]);
    expect(await p.evaluate(() => document.querySelector('.sc-box')!.classList.contains('sc-editing'))).toBe(true);
    await p.keyboard.press('Escape');
    expect((await C(p, 'items')).map((i: { id: string }) => i.id)).toEqual(['h']);
    await p.close();
  });

  it('leaves a hidden member out of the union box and the outlines', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['a', 'b']);
    await p.evaluate(() => { document.getElementById('b')!.style.display = 'none'; (window as any).SageCanvas.update(); });
    const c = await chrome(p);
    expect(c.m).toEqual([[100, 100, 200, 100]]);
    expect(c.box).toEqual([[100, 100, 200, 100]]);
    await p.close();
  });

  it('drags the set as one moveMany, snapping the union box to a guide', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['a', 'b']);
    await msgs(p);
    const from = await at(p, 150, 150);
    await p.mouse.move(from.x, from.y);
    await p.mouse.down();
    const to = await at(p, 247, 160); // union right edge 997, 3 px from #h's and #p's left edge 1000
    await p.mouse.move(to.x, to.y, { steps: 4 });
    const gx = await p.evaluate(() => (document.querySelector('.sc-gx') as HTMLElement).style);
    expect([gx.display, gx.left]).toEqual(['block', '1000px']);
    await p.mouse.up();
    expect(await msgs(p)).toEqual([{ type: 'moveMany', items: [{ id: 'a', left: 200, top: 110 }, { id: 'b', left: 700, top: 410 }] }]);
    expect(await style(p, 'b')).toMatchObject({ left: '700px', top: '410px' });
    expect(await C(p, 'selection')).toBe('a');
    expect(await C(p, 'items')).toHaveLength(2); // the set stays selected
    await click(p, 750, 450); // a click on a member without a drag selects just that member
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'select', id: 'b', ids: ['b'] }]);
    await p.close();
  });

  it('noSnapKey held from the press drags the set unsnapped, even when it is Ctrl', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { (window as any).SageCanvas.opts.noSnapKey = 'ctrlKey'; }); // the Linux app's key
    const ctrlDrag = async (x: number, y: number, dx: number) => {
      const from = await at(p, x, y), to = await at(p, x + dx, y + 10);
      await p.keyboard.down('Control');
      await p.mouse.move(from.x, from.y);
      await p.mouse.down();
      await p.mouse.move(to.x, to.y, { steps: 4 });
      await p.mouse.up();
      await p.keyboard.up('Control');
    };
    await C(p, 'selectMany', ['a', 'b']);
    await msgs(p);
    await ctrlDrag(150, 150, 97); // on the primary: union right edge 997 stays 3 px short of 1000
    expect(await msgs(p)).toEqual([{ type: 'moveMany', items: [{ id: 'a', left: 197, top: 110 }, { id: 'b', left: 697, top: 410 }] }]);
    await ctrlDrag(750, 450, 3); // on another member: the set still moves as one
    expect(await msgs(p)).toEqual([{ type: 'moveMany', items: [{ id: 'a', left: 200, top: 120 }, { id: 'b', left: 700, top: 420 }] }]);
    expect(await C(p, 'items')).toHaveLength(2);
    await p.close();
  });

  it('nudges the set with one settled moveMany', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['a', 'b']);
    await msgs(p);
    await p.evaluate(() => { (window as any).SageCanvas.opts.nudgeDelay = 1000; });
    await p.keyboard.press('ArrowRight');
    await p.keyboard.press('ArrowRight');
    await p.keyboard.press('Shift+ArrowDown');
    await p.waitForTimeout(1200);
    expect(await msgs(p)).toEqual([{ type: 'moveMany', items: [{ id: 'a', left: 102, top: 110 }, { id: 'b', left: 602, top: 410 }] }]);
    expect(await style(p, 'a')).toMatchObject({ left: '102px', top: '110px' });
    await C(p, 'selectMany', ['a', 'inner']); // a member that cannot move: the arrows go to the film
    expect(await C(p, 'key', 'ArrowRight', {})).toBe(false);
    await p.close();
  });

  it('nudges and drags a set member under a scaled ancestor by the same stage px', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => {
      const cam = document.createElement('div'); // a camera: every CSS px inside it is 2 stage px
      cam.style.cssText = 'position:absolute;left:0;top:0;width:960px;height:540px;transform:scale(2);transform-origin:0 0';
      cam.appendChild(document.getElementById('b')!);
      document.getElementById('s1')!.appendChild(cam);
      (window as any).SageCanvas.opts.nudgeDelay = 1000;
    });
    await C(p, 'selectMany', ['a', 'b']);
    await msgs(p);
    for (let i = 0; i < 3; i++) await p.keyboard.press('Shift+ArrowRight'); // 30 stage px
    await p.keyboard.press('ArrowDown');
    await p.waitForTimeout(1200);
    expect(await msgs(p)).toEqual([{ type: 'moveMany', items: [{ id: 'a', left: 130, top: 101 }, { id: 'b', left: 615, top: 401 }] }]);
    const from = await at(p, 150, 150); // a drag: #b moves by half the stage delta too
    await p.keyboard.down('Meta');
    await p.mouse.move(from.x, from.y);
    await p.mouse.down();
    const to = await at(p, 190, 170);
    await p.mouse.move(to.x, to.y, { steps: 4 });
    await p.mouse.up();
    await p.keyboard.up('Meta');
    expect(await msgs(p)).toEqual([{ type: 'moveMany', items: [{ id: 'a', left: 170, top: 121 }, { id: 'b', left: 635, top: 411 }] }]);
    await p.close();
  });

  it('still posts a single move for one selected object', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await drag(p, await at(p, 150, 150), 37, 3);
    expect((await msgs(p)).map((m) => [m.type, m.id, m.left, m.top])).toEqual([['select', 'a', 100, 100], ['move', 'a', 137, 103]]);
    await p.keyboard.press('ArrowLeft');
    await p.waitForTimeout(200);
    expect(await msgs(p)).toEqual([{ type: 'move', id: 'a', left: 136, top: 103 }]);
    await p.close();
  });

  /** Drags a union handle with Cmd held (no snapping), and Shift or Alt when given. */
  async function resizeSet(p: Page, h: string, dx: number, dy: number, key?: string) {
    if (key) await p.keyboard.down(key);
    await drag(p, await handle(p, h), dx, dy, true);
    if (key) await p.keyboard.up(key);
  }

  it('a union handle scales each member about the anchor into one resizeMany; Shift keeps the aspect', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['a', 'b']); // union 100,100 800 x 500
    await msgs(p);
    await resizeSet(p, 'se', 80, 10, 'Shift'); // width +10% leads: 880 x 550
    expect(await msgs(p)).toEqual([{ type: 'resizeMany', items: [
      { id: 'a', left: 100, top: 100, width: 220, height: 110 },
      { id: 'b', left: 650, top: 430, width: 330, height: 220 },
    ] }]);
    expect(await style(p, 'b')).toEqual({ left: '650px', top: '430px', width: '330px', height: '220px' });
    expect(await C(p, 'items')).toHaveLength(2); // the set stays selected
    await resizeSet(p, 'e', -88, 40); // only the width: 792 of 880
    expect(await msgs(p)).toEqual([{ type: 'resizeMany', items: [
      { id: 'a', left: 100, top: 100, width: 198, height: 110 },
      { id: 'b', left: 595, top: 430, width: 297, height: 220 },
    ] }]);
    await p.close();
  });

  it('a width-only union drag under a fractional scaled ancestor leaves top and height alone', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => {
      const cam = document.createElement('div'); // 0.75 stage px per CSS px, at a fractional top
      cam.style.cssText = 'position:absolute;left:0;top:0.4px;width:1920px;height:1080px;transform:scale(0.75);transform-origin:0 0';
      cam.append(document.getElementById('a')!, document.getElementById('b')!);
      document.getElementById('s1')!.appendChild(cam);
    });
    await C(p, 'selectMany', ['a', 'b']); // union 75,75.4 600 x 375
    await msgs(p);
    await resizeSet(p, 'e', 60, 40); // x 1.1 only
    expect(await msgs(p)).toEqual([{ type: 'resizeMany', items: [
      { id: 'a', left: 100, top: 100, width: 220, height: 100 },
      { id: 'b', left: 650, top: 400, width: 330, height: 200 },
    ] }]);
    await p.close();
  });

  it('Alt scales the set about the centre of the union box', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['a', 'b']);
    await msgs(p);
    await resizeSet(p, 'se', 80, 50, 'Alt'); // both sides move: 960 x 600 about (500, 350)
    expect(await msgs(p)).toEqual([{ type: 'resizeMany', items: [
      { id: 'a', left: 20, top: 50, width: 240, height: 120 },
      { id: 'b', left: 620, top: 410, width: 360, height: 240 },
    ] }]);
    await p.close();
  });

  it('scales the children of an x-group with it, in a set and on its own', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => {
      const g = document.createElement('div');
      g.id = 'g';
      g.className = 'x-group';
      g.style.cssText = 'position:absolute;left:600px;top:50px;width:400px;height:200px';
      g.innerHTML = '<div id="c1" style="position:absolute;left:0;top:0;width:100px;height:50px;background:#c3c"></div>'
        + '<div id="c2" class="x-group" style="position:absolute;left:200px;top:100px;width:200px;height:100px">'
        + '<div id="c3" style="position:absolute;left:100px;top:0;width:100px;height:50px;background:#3cc"></div></div>';
      document.getElementById('s1')!.appendChild(g);
    });
    await C(p, 'selectMany', ['a', 'g']); // union 100,50 900 x 200
    await msgs(p);
    await resizeSet(p, 'se', 90, 20); // x 1.1, y 1.1
    expect(await msgs(p)).toEqual([{ type: 'resizeMany', items: [
      { id: 'a', left: 100, top: 105, width: 220, height: 110 },
      { id: 'g', left: 650, top: 50, width: 440, height: 220 },
      { id: 'c1', left: 0, top: 0, width: 110, height: 55 },
      { id: 'c2', left: 220, top: 110, width: 220, height: 110 },
      { id: 'c3', left: 110, top: 0, width: 110, height: 55 }, // a nested group's children scale too
    ] }]);
    expect(await style(p, 'c2')).toEqual({ left: '220px', top: '110px', width: '220px', height: '110px' });
    await C(p, 'select', 'g'); // a lone group resizes with its children too
    await msgs(p);
    await resizeSet(p, 'se', 220, 110); // 660 x 330 of 440 x 220
    expect(await msgs(p)).toEqual([{ type: 'resizeMany', items: [
      { id: 'g', left: 650, top: 50, width: 660, height: 330 },
      { id: 'c1', left: 0, top: 0, width: 165, height: 83 },
      { id: 'c2', left: 330, top: 165, width: 330, height: 165 },
      { id: 'c3', left: 165, top: 0, width: 165, height: 83 },
    ] }]);
    await p.close();
  });

  it('a lone x-group without an id resizes alone with a plain resize; a rotated one shows no handles', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    const key = await p.evaluate(() => {
      const g = document.createElement('div'), r = document.createElement('div');
      g.className = r.className = 'x-group';
      r.id = 'rg';
      g.style.cssText = 'position:absolute;left:1000px;top:100px;width:400px;height:200px';
      r.style.cssText = 'position:absolute;left:1000px;top:600px;width:400px;height:200px;rotate:90deg';
      g.innerHTML = '<div id="k1" style="position:absolute;left:0;top:0;width:100px;height:50px;background:#c3c"></div>';
      r.innerHTML = '<div id="k2" style="position:absolute;left:0;top:0;width:100px;height:50px;background:#c3c"></div>';
      document.getElementById('s1')!.append(g, r);
      return (window as any).SageCanvas.keyOf(g);
    });
    await C(p, 'select', key);
    await msgs(p);
    await resizeSet(p, 'se', 40, 20);
    expect(await msgs(p)).toEqual([{ type: 'resize', id: key, left: 1000, top: 100, width: 440, height: 220 }]);
    // a rotated one shows no resize handles: D8.3 hides them on a turned object, and D8.8 brings resizing back
    await C(p, 'select', 'rg');
    await msgs(p);
    expect(await p.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.sage-canvas-overlay .sc-h')).filter((n) => getComputedStyle(n).display !== 'none').length)).toBe(0);
    await p.close();
  });

  it('an image in the set keeps the union aspect on a corner drag', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => {
      const img = document.createElement('img');
      img.id = 'im';
      img.style.cssText = 'position:absolute;left:1000px;top:100px;width:100px;height:100px';
      document.getElementById('s1')!.appendChild(img);
    });
    await C(p, 'selectMany', ['a', 'im']); // union 100,100 1000 x 100
    await msgs(p);
    await resizeSet(p, 'se', 100, 0); // x 1.1 leads, y follows
    expect(await msgs(p)).toEqual([{ type: 'resizeMany', items: [
      { id: 'a', left: 100, top: 100, width: 220, height: 110 },
      { id: 'im', left: 1090, top: 100, width: 110, height: 110 },
    ] }]);
    await p.close();
  });

  it('hides the union handles when a member has an inline rotate; the set still moves', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['a', 'b']);
    await p.evaluate(() => { document.getElementById('b')!.style.rotate = '0deg'; (window as any).SageCanvas.update(); });
    expect((await chrome(p)).h).toHaveLength(8); // a zero angle keeps them
    await p.evaluate(() => { document.getElementById('b')!.style.rotate = '30deg'; (window as any).SageCanvas.update(); });
    expect((await chrome(p)).h).toEqual([]);
    await p.evaluate(() => { // a member in a rotated frame hides them too
      const f = document.createElement('div');
      f.style.cssText = 'position:absolute;left:0;top:0;width:1920px;height:1080px;rotate:30deg';
      document.getElementById('b')!.style.rotate = '';
      f.append(document.getElementById('b')!);
      document.getElementById('s1')!.appendChild(f);
      (window as any).SageCanvas.update();
    });
    expect((await chrome(p)).h).toEqual([]);
    await msgs(p);
    await drag(p, await at(p, 150, 150), 20, 10, true);
    expect((await msgs(p)).map((m) => m.type)).toEqual(['moveMany']);
    await p.close();
  });

  it('keeps one selection and the old messages without opts.build', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await click(p, 150, 150);
    await click(p, 700, 500, 'Shift');
    const m = await msgs(p);
    expect(m.map((x) => [x.type, x.id, 'ids' in x])).toEqual([['select', 'a', false], ['select', 'b', false]]);
    expect(await C(p, 'toggle', 'a')).toBeNull();
    expect(await C(p, 'selectMany', ['a', 'b'])).toBeNull();
    expect(await C(p, 'selection')).toBe('b');
    expect(await msgs(p)).toEqual([]);
    await p.close();
  });
});

describe('draw-to-place tool mode', () => {
  const C = (p: Page, fn: string, ...args: unknown[]) => p.evaluate(([fn, args]) => (window as any).SageCanvas[fn as string](...(args as unknown[])), [fn, args] as const);
  const cursor = (p: Page) => p.evaluate(() => getComputedStyle(document.querySelector('.stage')!).cursor);
  const hudText = (p: Page) => p.evaluate(() => document.querySelector<HTMLElement>('.sage-canvas-overlay .sc-hud')!.textContent);
  /** Draws from stage point a to b, holding `keys`; returns the HUD text just before release. */
  async function draw(p: Page, a: [number, number], b: [number, number], keys: string[] = []) {
    const s = await at(p, ...a), e = await at(p, ...b);
    for (const k of keys) await p.keyboard.down(k);
    await p.mouse.move(s.x, s.y);
    await p.mouse.down();
    await p.mouse.move((s.x + e.x) / 2, (s.y + e.y) / 2, { steps: 3 });
    await p.mouse.move(e.x, e.y, { steps: 3 });
    const hud = await hudText(p);
    await p.mouse.up();
    for (const k of keys) await p.keyboard.up(k);
    return hud;
  }
  const noSnap = (p: Page) => p.evaluate(() => { (window as any).SageCanvas.opts.snap = 0; });

  it('arms with a crosshair, snaps the drawn box to other objects and disarms after one place', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    expect(await cursor(p)).not.toBe('crosshair');
    await C(p, 'setTool', 'box');
    expect(await cursor(p)).toBe('crosshair');
    // the press snaps to #a's right edge (300), the release to #b's top left corner (600, 400)
    expect(await draw(p, [303, 250], [597, 397])).toBe('W 300   H 150');
    expect(await msgs(p)).toEqual([{ type: 'place', tool: 'box', root: 's1', box: { left: 300, top: 250, width: 300, height: 150 } }]);
    expect(await C(p, 'tool')).toBeNull();
    expect(await cursor(p)).not.toBe('crosshair');
    await draw(p, [303, 250], [597, 397]); // disarmed: an empty-stage drag places nothing
    expect((await msgs(p)).filter((m) => m.type === 'place')).toEqual([]);
    await C(p, 'setTool', 'text'); // a click places a zero box for the host's default size
    const c = await at(p, 1202, 1000);
    await p.mouse.click(c.x, c.y);
    expect(await msgs(p)).toEqual([{ type: 'place', tool: 'text', root: 's1', box: { left: 1202, top: 1000, width: 0, height: 0 } }]);
    await expect(C(p, 'setTool', 'bogus')).rejects.toThrow('setTool: unknown kind bogus');
    await p.close();
  });

  it('squares the box with Shift and draws from the centre with Alt', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await noSnap(p);
    const place = async () => (await msgs(p)).map((m) => m.box);
    await C(p, 'setTool', 'ellipse');
    expect(await draw(p, [1200, 150], [1300, 230], ['Shift'])).toBe('W 100   H 100');
    expect(await place()).toEqual([{ left: 1200, top: 150, width: 100, height: 100 }]);
    await C(p, 'setTool', 'ellipse');
    await draw(p, [1200, 150], [1120, 60], ['Shift']); // up and left: the longer side wins
    expect(await place()).toEqual([{ left: 1110, top: 60, width: 90, height: 90 }]);
    await C(p, 'setTool', 'box');
    expect(await draw(p, [1200, 500], [1250, 530], ['Alt'])).toBe('W 100   H 60');
    expect(await place()).toEqual([{ left: 1150, top: 470, width: 100, height: 60 }]);
    await C(p, 'setTool', 'box');
    await draw(p, [1200, 500], [1250, 530], ['Alt', 'Shift']);
    expect(await place()).toEqual([{ left: 1150, top: 450, width: 100, height: 100 }]);
    await p.close();
  });

  it('disarms on Escape, posting tool null, and keeps the selection', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'select', 'a');
    await msgs(p);
    await C(p, 'setTool', 'image');
    await p.keyboard.press('Escape');
    expect(await msgs(p)).toEqual([{ type: 'tool', tool: null }]);
    expect(await C(p, 'tool')).toBeNull();
    expect(await C(p, 'selection')).toBe('a');
    expect(await cursor(p)).not.toBe('crosshair');
    const c = await at(p, 700, 500); // clicks select again
    await p.mouse.click(c.x, c.y);
    expect((await msgs(p)).map((m) => [m.type, m.id])).toEqual([['select', 'b']]);
    await p.close();
  });

  it('places into the visible scene under the press', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await noSnap(p);
    await p.evaluate(() => {
      document.getElementById('s1')!.style.display = 'none';
      const s2 = document.createElement('div');
      s2.className = 'scene';
      s2.id = 's2';
      s2.style.cssText = 'position:absolute;inset:0';
      document.querySelector('.stage')!.prepend(s2);
    });
    await C(p, 'setTool', 'box');
    await draw(p, [1200, 150], [1300, 230]);
    expect((await msgs(p)).map((m) => [m.type, m.root])).toEqual([['place', 's2']]);
    await p.close();
  });

  it('posts a zero box for a draw that snaps one side to nothing', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'setTool', 'box');
    await draw(p, [1200, 542], [1400, 538]); // both corners snap to the y=540 centre guide
    const [m] = await msgs(p);
    expect([m?.type, m?.box]).toEqual(['place', expect.objectContaining({ top: 540, width: 0, height: 0 })]);
    await p.close();
  });

  it('refuses a draw outside every visible scene and disarms', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { document.getElementById('s1')!.style.display = 'none'; });
    await C(p, 'setTool', 'box');
    await draw(p, [1200, 150], [1300, 230]);
    expect(await msgs(p)).toEqual([{ type: 'refused', id: null, reason: 'no-scene' }]);
    expect(await C(p, 'tool')).toBeNull();
    await p.close();
  });

  it('disarms when text editing begins and on disable', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'select', 'h');
    await C(p, 'setTool', 'box');
    await msgs(p);
    await p.keyboard.press('Enter');
    expect(await C(p, 'tool')).toBeNull();
    expect(await msgs(p)).toEqual([{ type: 'tool', tool: null }]);
    await p.keyboard.press('Escape'); // commits the edit
    expect(await p.evaluate(() => !!(window as any).SageCanvas.editing)).toBe(false);
    await C(p, 'setTool', 'box');
    await p.evaluate(() => { const w = window as any; w.SageCanvas.disable(); w.SageCanvas.enable({ build: true, post: (m: unknown) => w.__msgs.push(m) }); });
    expect(await C(p, 'tool')).toBeNull();
    expect(await cursor(p)).not.toBe('crosshair');
    await p.close();
  });
});

describe('arrow tool endpoint drag', () => {
  const C = (p: Page, fn: string, ...args: unknown[]) => p.evaluate(([fn, args]) => (window as any).SageCanvas[fn as string](...(args as unknown[])), [fn, args] as const);
  const hudText = (p: Page) => p.evaluate(() => document.querySelector<HTMLElement>('.sage-canvas-overlay .sc-hud')!.textContent);
  const lineShown = (p: Page) => p.evaluate(() => getComputedStyle(document.querySelector('.sage-canvas-overlay .sc-line')!).display !== 'none');
  /** Presses at stage point a and drags to b, holding `keys`; returns the HUD text before release. */
  async function press(p: Page, a: [number, number], b: [number, number], keys: string[] = []) {
    const s = await at(p, ...a), e = await at(p, ...b);
    for (const k of keys) await p.keyboard.down(k);
    await p.mouse.move(s.x, s.y);
    await p.mouse.down();
    await p.mouse.move((s.x + e.x) / 2, (s.y + e.y) / 2, { steps: 3 });
    await p.mouse.move(e.x, e.y, { steps: 3 });
    return hudText(p);
  }
  async function release(p: Page, keys: string[] = []) {
    await p.mouse.up();
    for (const k of keys) await p.keyboard.up(k);
  }
  const noSnap = (p: Page) => p.evaluate(() => { (window as any).SageCanvas.opts.snap = 0; });

  it('posts the press as the tail and the release as the head', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await noSnap(p);
    await C(p, 'setTool', 'arrow');
    expect(await press(p, [1500, 200], [1200, 300])).toBe('L 316   162°');
    expect(await lineShown(p)).toBe(true);
    await release(p);
    expect(await msgs(p)).toEqual([{ type: 'place', tool: 'arrow', root: 's1', x1: 1500, y1: 200, x2: 1200, y2: 300 }]);
    expect(await C(p, 'tool')).toBeNull();
    expect(await lineShown(p)).toBe(false);
    await p.close();
  });

  it('snaps each endpoint to target edges and centres', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'setTool', 'arrow');
    // the tail snaps to #a's right edge and centre (300, 150), the head to #b's left edge and centre (600, 500)
    expect(await press(p, [303, 152], [597, 497])).toBe('L 461   49°');
    await release(p);
    expect(await msgs(p)).toEqual([{ type: 'place', tool: 'arrow', root: 's1', x1: 300, y1: 150, x2: 600, y2: 500 }]);
    await p.close();
  });

  it('keeps the angle on 15 degree steps with Shift', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await noSnap(p);
    const angle = (m: Msg) => Math.atan2((m.y2 as number) - (m.y1 as number), (m.x2 as number) - (m.x1 as number)) * 180 / Math.PI;
    const length = (m: Msg) => Math.hypot((m.x2 as number) - (m.x1 as number), (m.y2 as number) - (m.y1 as number));
    await C(p, 'setTool', 'arrow');
    expect(await press(p, [1200, 300], [1300, 330], ['Shift'])).toBe('L 104   15°');
    await release(p, ['Shift']);
    let m = (await msgs(p))[0]!;
    expect([m.x1, m.y1]).toEqual([1200, 300]);
    expect(angle(m)).toBeCloseTo(15, 1);
    expect(length(m)).toBeCloseTo(Math.hypot(100, 30), 0);
    await C(p, 'setTool', 'arrow');
    expect(await press(p, [1200, 300], [1100, 210], ['Shift'])).toBe('L 135   -135°');
    await release(p, ['Shift']);
    m = (await msgs(p))[0]!;
    expect(angle(m)).toBeCloseTo(-135, 1);
    await p.close();
  });

  it('keeps the host envelope kind canvas on place and tool messages', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => {
      const w = window as any;
      w.__host = [];
      w.sageHost = { post: (m: unknown) => w.__host.push(m) };
      w.SageCanvas.disable(); w.SageCanvas.enable({ build: true });
    });
    await noSnap(p);
    await C(p, 'setTool', 'arrow');
    await press(p, [1500, 200], [1200, 300]);
    await release(p);
    await C(p, 'setTool', 'box');
    await p.keyboard.press('Escape');
    const host = (await p.evaluate(() => (window as any).__host)) as Msg[];
    expect(host.filter((m) => m.type === 'place' || m.type === 'tool')).toEqual([
      { kind: 'canvas', type: 'place', tool: 'arrow', root: 's1', x1: 1500, y1: 200, x2: 1200, y2: 300 },
      { kind: 'canvas', type: 'tool', tool: null },
    ]);
    await p.close();
  });

  it('disarms on Escape mid-drag and places nothing', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'setTool', 'arrow');
    await press(p, [1200, 300], [1400, 400]);
    await p.keyboard.press('Escape');
    expect(await lineShown(p)).toBe(false);
    await release(p);
    expect(await msgs(p)).toEqual([{ type: 'tool', tool: null }]);
    expect(await C(p, 'tool')).toBeNull();
    await p.close();
  });
});

describe('group and ungroup plans (a live-DOM trial)', () => {
  const C = (p: Page, fn: string, ...args: unknown[]) => p.evaluate(([fn, args]) => (window as any).SageCanvas[fn as string](...(args as unknown[])), [fn, args] as const);
  /** The stage's markup, which a trial must leave byte for byte as it was. */
  const html = (p: Page) => p.evaluate(() => document.querySelector('.stage')!.outerHTML);
  const addStyle = (p: Page, css: string) => p.evaluate((css) => { const s = document.createElement('style'); s.textContent = css; document.head.append(s); }, css);

  it('plans the union box and each member\'s offset in it, and restores the DOM exactly', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    const before = await html(p);
    expect(await C(p, 'planGroup', ['b', 'a'])).toEqual({
      ok: true, ids: ['a', 'b'], box: { left: 100, top: 100, width: 800, height: 500 },
      children: { a: { left: 0, top: 0 }, b: { left: 500, top: 300 } },
    });
    expect(await html(p)).toBe(before);
    await C(p, 'selectMany', ['b', 'h']); // the set by default; #ghost between them, clear of #b, stays below
    await msgs(p);
    expect(await C(p, 'planGroup')).toMatchObject({ ok: true, ids: ['b', 'h'], box: { left: 600, top: 400 }, children: { b: { left: 0, top: 0 }, h: { left: 400, top: 300 } } });
    expect(await html(p)).toBe(before);
    expect(await allMsgs(p)).toEqual([]); // posts nothing
    await p.close();
  });

  it('plans an ungroup with each child placed in the wrapper\'s parent', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend',
      '<div id="g" class="x-group" style="position:absolute;left:300px;top:200px;width:400px;height:300px">' +
      '<div id="g1" style="position:absolute;left:10px;top:20px;width:50px;height:50px;background:#000"></div> ' +
      '<div id="g2" style="position:absolute;left:100px;top:150px;width:50px;height:50px;background:#000"></div></div>'));
    const before = await html(p);
    expect(await C(p, 'planUngroup', 'g')).toEqual({ ok: true, id: 'g', children: { g1: { left: 310, top: 220 }, g2: { left: 400, top: 350 } } });
    expect(await html(p)).toBe(before);
    expect(await C(p, 'planUngroup', 'wrap')).toMatchObject({ ok: false, reason: 'child-no-id' });
    expect(await allMsgs(p)).toEqual([]);
    await p.evaluate(() => document.getElementById('g')!.insertAdjacentText('afterbegin', 'Label'));
    expect(await C(p, 'planUngroup', 'g')).toMatchObject({ ok: false, reason: 'group-text' });
    await p.close();
  });

  it('refuses when a wrapper paints, clips or stacks on its own, or a member would paint over a sibling', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await addStyle(p, '.card { background: red; overflow: hidden; opacity: .5; border-radius: 20px }');
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend',
      '<div id="g" class="card" style="position:absolute;left:100px;top:100px;width:200px;height:100px">' +
      '<div id="g1" style="position:absolute;left:0;top:0;width:400px;height:50px"></div></div>'));
    expect(await C(p, 'planUngroup', 'g')).toMatchObject({ ok: false, reason: 'layout-changed' });
    expect(await C(p, 'planGroup', ['a', 'ghost'])).toMatchObject({ ok: true });
    await addStyle(p, '#b { left: 150px !important; top: 150px !important }'); // #b, between them, under #a
    expect(await C(p, 'planGroup', ['a', 'ghost'])).toMatchObject({ ok: false, reason: 'layout-changed', message: '#a would paint over #b' });
    await addStyle(p, '#s1 div { opacity: .8 }'); // the new wrapper would match it too
    expect(await C(p, 'planGroup', ['h', 'p'])).toMatchObject({ ok: false, reason: 'layout-changed' });
    await p.close();
  });

  it('keeps animation times and scroll offsets through a trial', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await addStyle(p, '@keyframes spin { to { transform: rotate(360deg) } }');
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend',
      '<div id="an" style="position:absolute;left:0;top:900px;width:50px;height:50px;animation:spin 10s linear infinite paused"></div>' +
      '<div id="sc" style="position:absolute;left:100px;top:900px;width:50px;height:50px;overflow:auto"><div style="height:1000px"></div></div>'));
    const state = () => p.evaluate(() => [document.getElementById('an')!.getAnimations()[0]!.currentTime, document.getElementById('sc')!.scrollTop]);
    await p.evaluate(() => { document.getElementById('an')!.getAnimations()[0]!.currentTime = 5000; document.getElementById('sc')!.scrollTop = 300; });
    expect(await C(p, 'planGroup', ['an', 'sc'])).toMatchObject({ ok: true });
    expect(await state()).toEqual([5000, 300]);
    await p.close();
  });

  it('refuses with layout-changed when a member would move or restyle', async () => {
    const p = await open(path.join(tmp, 'flow.html'));
    const before = await html(p);
    expect(await C(p, 'planGroup', ['flow', 'flow2'])).toMatchObject({ ok: false, reason: 'layout-changed' }); // in a flex column
    expect(await html(p)).toBe(before);
    await p.close();
    const q = await open(path.join(tmp, 'synthetic.html'));
    await addStyle(q, '#s1 > #b { color: rgb(1, 2, 3) }'); // b leaves #s1: same box, other colour
    expect(await C(q, 'planGroup', ['a', 'b'])).toMatchObject({ ok: false, reason: 'layout-changed' });
    expect(await C(q, 'planGroup', ['a', 'ghost'])).toMatchObject({ ok: true });
    await q.close();
    const r = await open(path.join(tmp, 'synthetic.html'));
    await addStyle(r, '#s1 > #b { opacity: 0.6 }'); // a unitless number gets no px tolerance
    expect(await C(r, 'planGroup', ['a', 'b'])).toMatchObject({ ok: false, reason: 'layout-changed' });
    await r.close();
  });

  it('refuses members that are not siblings, and unknown ids', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    expect(await C(p, 'planGroup', ['a', 'inner'])).toMatchObject({ ok: false, reason: 'not-siblings' });
    expect(await C(p, 'planGroup', ['a', 'nope'])).toMatchObject({ ok: false, reason: 'no-element' });
    expect(await C(p, 'planGroup', [])).toMatchObject({ ok: false, reason: 'no-members' });
    expect(await C(p, 'planUngroup', 'a')).toMatchObject({ ok: false, reason: 'no-members' });
    await p.close();
  });

  it('plans grouping #need1 and #need2 and refuses ungrouping #stations (compiled ISSTA)', async () => {
    const p = await open(path.join(tmp, 'build/index.html'), { build: true });
    const before = await html(p);
    const plan = await C(p, 'planGroup', ['need1', 'need2']);
    expect(plan).toMatchObject({ ok: true, ids: ['need1', 'need2'] });
    expect(plan.children.need2.left - plan.children.need1.left).toBe(760);
    expect(await C(p, 'planUngroup', 'stations')).toMatchObject({ ok: false, reason: 'layout-changed' });
    expect(await html(p)).toBe(before);
    expect(await allMsgs(p)).toEqual([]);
    await p.close();
  });
});

describe('build info (activeRoot, stack, paint)', () => {
  const C = (p: Page, js: string) => p.evaluate(js);
  it('reports the visible scene as the active root on a 2-scene page', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, `document.getElementById('s1').insertAdjacentHTML('afterend', '<div class="scene" id="s2" style="opacity:0"><div id="z" style="position:absolute;left:0;top:0;width:10px;height:10px;background:#000"></div></div>')`);
    expect(await C(p, 'SageCanvas.activeRoot()')).toBe('s1');
    await C(p, `document.getElementById('s2').style.opacity = '1'`);
    expect(await C(p, 'SageCanvas.activeRoot()')).toBe('s2'); // both show: the one on top
    await C(p, `document.getElementById('s1').style.opacity = '0'`);
    expect(await C(p, 'SageCanvas.activeRoot()')).toBe('s2');
    await C(p, `document.getElementById('s2').style.display = 'none'`);
    expect(await C(p, 'SageCanvas.activeRoot()')).toBeNull();
    await p.close();
  });

  it('stack reports the siblings with their inline z or auto', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, `document.getElementById('b').style.zIndex = '2'`);
    const s = await C(p, `SageCanvas.stack('b')`) as { id: string; z: number | string; position: string }[];
    expect(s.map((x) => x.id)).toEqual(['a', 'b', 'ghost', 'h', 'p', 'blk', 'card', 's1>div:5', 'wrap']);
    expect(s[0]).toEqual({ id: 'a', z: 'auto', position: 'absolute' });
    expect(s[1]).toEqual({ id: 'b', z: 2, position: 'absolute' });
    expect(await C(p, `SageCanvas.stack('card>div.ttl')`)).toEqual([
      { id: 'card>div.cap', z: 'auto', position: 'static' }, { id: 'card>div.ttl', z: 'auto', position: 'static' }, { id: 'card>div.dsc', z: 'auto', position: 'static' },
    ]);
    expect(await C(p, `SageCanvas.stack('nope')`)).toBeNull();
    await p.close();
  });

  it('info reports cls, made, paint and root under opts.build only', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, `Object.assign(document.getElementById('a'), { className: 'x-box hot' }).dataset.made = 'app';
      Object.assign(document.getElementById('a').style, { border: '3px dashed #00ff00', borderRadius: '12px', opacity: '0.5' })`);
    const a = await C(p, `SageCanvas.info('a')`) as Msg;
    expect(a).toMatchObject({ cls: 'x-box hot', made: 'app', root: 's1',
      paint: { fill: '#cc3333', borderWidth: 3, borderStyle: 'dashed', borderColor: '#00ff00', radius: 12, opacity: 0.5 } });
    expect(await C(p, `SageCanvas.info('b')`)).toMatchObject({ cls: '', made: null, root: 's1' });
    expect(await C(p, `SageCanvas.info('card>div.ttl')`)).toMatchObject({ root: 's1', paint: { fill: 'rgba(0, 0, 0, 0)', borderWidth: 0 } });
    expect(await C(p, `SageCanvas.info('black')`)).toMatchObject({ root: null });
    await p.close();
    const q = await open(path.join(tmp, 'synthetic.html'));
    const plain = await C(q, `SageCanvas.info('a')`) as Msg;
    for (const k of ['cls', 'made', 'paint', 'root']) expect(plain).not.toHaveProperty(k);
    await q.close();
  });

  it('paint radius resolves percentages to px and is null for an elliptical corner', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    const radius = async (css: string) => {
      await C(p, `Object.assign(document.getElementById('b').style, ${css})`);
      return ((await C(p, `SageCanvas.info('b')`)) as { paint: { radius: number | null } }).paint.radius;
    };
    expect(await radius(`{ width: '96px', height: '96px', borderRadius: '50%' }`)).toBe(48);
    expect(await radius(`{ width: '200px', height: '100px', borderRadius: '50%' }`)).toBeNull();
    expect(await radius(`{ borderRadius: '10px / 30px' }`)).toBeNull();
    expect(await radius(`{ borderRadius: '7px' }`)).toBe(7);
    await p.close();
  });
});

describe('context menu and file drop (opts.menu, opts.drop)', () => {
  /** Dispatches a contextmenu at a stage point; true when the page's default was prevented. */
  const rightClick = (p: Page, x: number, y: number) => p.evaluate(([x, y]) => {
    const r = document.querySelector('.stage')!.getBoundingClientRect(), k = r.width / 1920;
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + x * k, clientY: r.top + y * k });
    document.elementFromPoint(e.clientX, e.clientY)!.dispatchEvent(e);
    return e.defaultPrevented;
  }, [x, y] as const);
  /** Drags a file of `size` bytes over a stage point and drops it; which defaults were prevented. */
  const dropFile = (p: Page, x: number, y: number, size: number, type = 'image/png') => p.evaluate(([x, y, size, type]) => {
    const r = document.querySelector('.stage')!.getBoundingClientRect(), k = r.width / 1920;
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(size).fill(65)], 'pic.png', { type }));
    const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + x * k, clientY: r.top + y * k };
    const over = new DragEvent('dragover', at), drop = new DragEvent('drop', at);
    const target = document.elementFromPoint(at.clientX, at.clientY)!;
    target.dispatchEvent(over);
    target.dispatchEvent(drop);
    return [over.defaultPrevented, drop.defaultPrevented];
  }, [x, y, size, type] as const);
  const settle = (p: Page) => p.waitForTimeout(100); // FileReader is asynchronous

  it('with opts.menu a right-click selects what is under the pointer, then posts menu', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true, menu: true });
    expect(await rightClick(p, 750, 500)).toBe(true);
    const m = await msgs(p);
    expect(m.map((x) => x.type)).toEqual(['select', 'menu']);
    expect(m[0]!.id).toBe('b');
    expect(m[1]).toEqual({ type: 'menu', id: 'b', x: 750, y: 500 });
    expect(await rightClick(p, 750, 500)).toBe(true); // already selected: no new select
    expect(await msgs(p)).toEqual([{ type: 'menu', id: 'b', x: 750, y: 500 }]);
    expect(await rightClick(p, 50, 1000)).toBe(true); // empty stage
    expect(await msgs(p)).toEqual([{ type: 'select', id: null }, { type: 'menu', id: null, x: 50, y: 1000 }]);
    await p.close();
  });

  it('without opts.menu, or without opts.build, the browser default is untouched', async () => {
    for (const flags of [{ build: true }, { menu: true }]) {
      const p = await open(path.join(tmp, 'synthetic.html'), flags);
      expect(await rightClick(p, 750, 500)).toBe(false);
      expect(await msgs(p)).toEqual([]);
      await p.close();
    }
  });

  it('with opts.drop a dropped image posts drop in stage px, as base64', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true, drop: true });
    expect(await dropFile(p, 960, 540, 3)).toEqual([true, true]);
    await settle(p);
    expect(await msgs(p)).toEqual([{ type: 'drop', name: 'pic.png', mime: 'image/png', data: 'QUFB', x: 960, y: 540 }]);
    expect(await dropFile(p, 960, 540, 3, 'text/html')).toEqual([true, true]); // not an image
    await settle(p);
    expect(await msgs(p)).toEqual([]);
    await p.close();
  });

  it('ignores an image over 20 MB', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true, drop: true });
    expect(await dropFile(p, 960, 540, 20 * 1024 * 1024 + 1)).toEqual([true, true]);
    await settle(p);
    expect(await msgs(p)).toEqual([]);
    await p.close();
  });

  it('keeps the text menu while editing, and leaves the letterbox and playback alone', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true, menu: true, drop: true, height: 1200 });
    const c = await at(p, 1545, 575);
    await p.mouse.dblclick(c.x, c.y); // editing the card's description
    await msgs(p);
    expect(await rightClick(p, 1545, 575)).toBe(false); // the browser's text menu
    expect(await rightClick(p, 960, 1100)).toBe(false); // the letterbox below the stage
    expect(await dropFile(p, 960, 1100, 3)).toEqual([true, true]); // taken so the page stays, not posted
    await settle(p);
    expect(await msgs(p)).toEqual([]);
    await p.close();
    const b = await open(path.join(tmp, 'build/index.html'), { build: true, menu: true, drop: true });
    await b.evaluate(() => (window as any).T.play());
    await msgs(b);
    expect(await rightClick(b, 960, 540)).toBe(false);
    expect(await dropFile(b, 960, 540, 3)).toEqual([false, false]);
    await settle(b);
    expect(await msgs(b)).toEqual([]);
    await b.close();
  });

  it('without opts.drop, or without opts.build, the browser default is untouched', async () => {
    for (const flags of [{ build: true }, { drop: true }]) {
      const p = await open(path.join(tmp, 'synthetic.html'), flags);
      expect(await dropFile(p, 960, 540, 3)).toEqual([false, false]);
      await settle(p);
      expect(await msgs(p)).toEqual([]);
      await p.close();
    }
  });
});

describe('layers snapshot probe', () => {
  it('reads each [id] element at each time without painting, restores T.t and posts nothing (compiled ISSTA)', async () => {
    const p = await open(path.join(tmp, 'build/index.html'));
    await p.evaluate(() => (window as any).T.seek(20.5));
    await p.evaluate(() => {
      (window as any).SageCanvas.select('c4-h');
      document.getElementById('src1')!.setAttribute('data-made', 'claude');
      document.getElementById('src1')!.setAttribute('data-locked', '');
      document.getElementById('src1')!.setAttribute('data-name', 'First source');
    });
    await p.waitForTimeout(50);
    await allMsgs(p);
    let renders = 0;
    await p.exposeFunction('__countRender', () => { renders++; });
    await p.evaluate(() => {
      const w = window as any;
      w.__synced = [];
      w.__bc = new BroadcastChannel('talk-sync');
      w.__bc.onmessage = (e: MessageEvent) => w.__synced.push(e.data);
    });
    const snap = await p.evaluate(() => {
      const T = (window as any).T, prev = T.onRender;
      T.onRender = (t: number) => { (window as any).__countRender(); prev?.(t); };
      const r = (window as any).SageCanvas.layers([5, 13.5]);
      T.onRender = prev;
      return { r, t: T.t, hasSync: typeof T.sync === 'function' };
    });
    await p.waitForTimeout(50);
    expect(await allMsgs(p)).toEqual([]);
    expect(renders).toBe(0); // the host's render hook does not see the probe
    expect(snap.hasSync).toBe(true); // the presenter sync is back after the probe
    expect(await p.evaluate(() => (window as any).__synced)).toEqual([]); // nothing went to a presenter
    expect(snap.t).toBe(20.5);
    const { r } = snap;
    expect(r.times).toEqual([5, 13.5]);
    const row = (id: string) => r.rows.find((x: any) => x.id === id);
    expect(row('c1-eye').bits).toBe('01'); // its entrance comes between the two holds
    expect(row('t-g').bits).toBe('10');
    expect(row('src1')).toMatchObject({ parent: 'stations', root: 'c4', tag: 'div', made: 'claude', locked: true, name: 'First source' });
    expect(row('stations')).toMatchObject({ parent: 'c4', root: 'c4', made: null, locked: false, name: null });
    expect(row('c4')).toMatchObject({ parent: null, root: 'c4' });
    expect(row('dfb')).toMatchObject({ parent: null, root: 'dfb' });
    expect(row('wsvg')).toMatchObject({ parent: null, root: 'wsvg' }); // a world layer is a root too
    expect(row('bugchip').z).toBe(1);
    expect(r.rows.some((x: any) => x.id === 'slideno')).toBe(false);
    expect(Math.max(...r.rows.map((x: any) => x.snippet.length))).toBe(80);
    expect(row('c4').snippet.length).toBe(80);
    expect(row('c4-eye').snippet).toBe('Building DroidFixBench');
    expect(JSON.parse(JSON.stringify(r))).toEqual(r); // plain JSON
    expect(await p.evaluate(() => (window as any).SageCanvas.layers('nope'))).toBeNull();
    await p.close();
  });

  it('puts the render hooks back when a render throws during the probe', async () => {
    const p = await open(path.join(tmp, 'build/index.html'));
    await p.evaluate(() => (window as any).T.seek(20.5));
    const out = await p.evaluate(() => {
      const T = (window as any).T, C = (window as any).SageCanvas;
      const hooks = { onRender: T.onRender, ui: T.ui, sync: T.sync };
      T.tweens.push({ t: 0, dur: 1, ease: (x: number) => x, fn: () => { throw new Error('boom'); } });
      let err = '';
      try { C.layers([5]); } catch (e) { err = (e as Error).message; }
      T.tweens.pop();
      return {
        err, probing: C._probing,
        same: T.onRender === hooks.onRender && T.ui === hooks.ui && T.sync === hooks.sync,
      };
    });
    expect(out).toEqual({ err: 'boom', probing: false, same: true });
    await p.close();
  });

  it('skips empty ids, caps names, snippets and rows by code point, and waits out a drag (compiled ISSTA)', async () => {
    const p = await open(path.join(tmp, 'build/index.html'));
    await p.evaluate(() => (window as any).T.seek(20.5));
    const out = await p.evaluate(() => {
      const C = (window as any).SageCanvas, src = document.getElementById('src1')!;
      src.insertAdjacentHTML('beforeend', '<span id=""><i id="kid">k</i></span><span id="emo"></span>');
      document.getElementById('emo')!.textContent = 'x'.repeat(79) + '\u{1F600}y';
      src.setAttribute('data-name', 'n'.repeat(200));
      const a = C.layers([5]);
      C.drag = {};
      const dragging = C.layers([5]);
      C.drag = null;
      const many = document.createElement('div');
      many.innerHTML = Array.from({ length: 2100 }, (_, i) => `<b id="m${i}"></b>`).join('');
      src.append(many);
      const b = C.layers([5]);
      return { rows: a.rows, dragging, count: b.rows.length };
    });
    const row = (id: string) => out.rows.find((x: any) => x.id === id);
    expect(out.rows.some((x: any) => x.id === '')).toBe(false);
    expect(row('kid').parent).toBe('src1');
    expect(row('emo').snippet).toBe('x'.repeat(79) + '\u{1F600}');
    expect(row('src1').name).toBe('n'.repeat(80));
    expect(out.dragging).toBeNull();
    expect(out.count).toBe(2000);
    await p.close();
  });
});

describe('arrow endpoint handles (opts.build)', () => {
  // core template('arrow', {id: 'arr', from: {x: 200, y: 300}, to: {x: 600, y: 300}})
  const ARROW = '<svg class="x-arrow" id="arr" data-made="app" data-head="end" viewBox="0 0 424 24" style="position:absolute;left:188px;top:288px;width:424px;height:24px;overflow:visible;color:#333"><line class="shaft" x1="12" y1="12" x2="402" y2="12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path class="head" d="M412 12 L402 17 L402 7 Z" fill="currentColor"/></svg>';
  const openArrow = async (build: boolean, html = ARROW) => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build });
    await p.evaluate((h) => { document.getElementById('s1')!.insertAdjacentHTML('beforeend', h); (window as any).SageCanvas.select('arr'); }, html);
    await msgs(p);
    return p;
  };
  const ends = (p: Page) => p.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.sage-canvas-overlay .sc-end'))
    .filter((n) => n.style.display !== 'none').map((n) => { const r = n.getBoundingClientRect(); return [n.dataset.end, r.left + r.width / 2, r.top + r.height / 2]; }));
  const shown = (p: Page) => p.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.sage-canvas-overlay .sc-h')).filter((n) => n.style.display !== 'none').length);

  it('shows two endpoint handles at the tips and no box handles', async () => {
    const p = await openArrow(true);
    expect(await shown(p)).toBe(0);
    expect(await ends(p)).toEqual([['from', 200, 300], ['to', 600, 300]]);
    await p.close();
  });

  it('an endpoint drag previews and posts arrow; smart guides snap unless the noSnapKey is held', async () => {
    const p = await openArrow(true);
    await p.mouse.move(600, 300);
    await p.mouse.down();
    await p.mouse.move(720, 380, { steps: 4 });
    expect(await p.evaluate(() => { const l = document.querySelector('.sage-canvas-overlay .sc-prev line')!; return ['x1', 'y1', 'x2', 'y2'].map((k) => +l.getAttribute(k)!); })).toEqual([200, 300, 720, 380]);
    await p.mouse.up();
    expect(await msgs(p)).toEqual([{ type: 'arrow', id: 'arr', from: { x: 200, y: 300 }, to: { x: 720, y: 380 } }]);
    await drag(p, { x: 200, y: 300 }, 547, 82); // x 747 snaps to #b's centre line 750
    expect(await msgs(p)).toEqual([{ type: 'arrow', id: 'arr', from: { x: 750, y: 382 }, to: { x: 600, y: 300 } }]);
    await drag(p, { x: 200, y: 300 }, 547, 82, true);
    expect(await msgs(p)).toEqual([{ type: 'arrow', id: 'arr', from: { x: 747, y: 382 }, to: { x: 600, y: 300 } }]);
    await p.close();
  });

  it('Shift snaps the angle to 45 degree steps', async () => {
    const p = await openArrow(true);
    await p.keyboard.down('Shift');
    await drag(p, { x: 600, y: 300 }, 120, 30);
    await drag(p, { x: 600, y: 300 }, 100, 330);
    await p.keyboard.up('Shift');
    const [flat, diag] = (await msgs(p)) as unknown as { to: { x: number; y: number } }[];
    expect(flat!.to.y).toBe(300);
    expect(flat!.to.x).toBeCloseTo(200 + Math.hypot(520, 30), 1);
    expect(diag!.to.x - 200).toBeCloseTo(diag!.to.y - 300, 1);
    expect(diag!.to.x - 200).toBeCloseTo(Math.hypot(500, 330) / Math.SQRT2, 1);
    await p.close();
  });

  it('maps the ends through a scaled parent and a stretched viewBox', async () => {
    const half = `<div id="cam" style="position:absolute;left:0;top:0;width:1920px;height:1080px;transform:scale(0.5);transform-origin:0 0">${ARROW}</div>`;
    let p = await openArrow(true, half);
    expect(await ends(p)).toEqual([['from', 100, 150], ['to', 300, 150]]);
    await drag(p, { x: 300, y: 150 }, 50, 20, true); // 50, 20 stage px are 100, 40 CSS px in the camera
    expect(await msgs(p)).toEqual([{ type: 'arrow', id: 'arr', from: { x: 200, y: 300 }, to: { x: 700, y: 340 } }]);
    await drag(p, { x: 200, y: 150 }, 20, 10, true); // a body drag moves by CSS px too
    expect(await msgs(p)).toEqual([{ type: 'move', id: 'arr', left: 228, top: 308 }]);
    await p.close();
    p = await openArrow(true, ARROW.replace('width:424px;height:24px', 'width:848px;height:48px'));
    expect(await ends(p)).toEqual([['from', 212, 312], ['to', 1012, 312]]);
    await p.close();
  });

  it('a body drag moves the arrow as a box', async () => {
    const p = await openArrow(true);
    await drag(p, { x: 400, y: 300 }, 40, 27, true); // Meta: no smart guides
    expect(await msgs(p)).toEqual([{ type: 'move', id: 'arr', left: 228, top: 315 }]);
    await p.close();
  });

  it('without opts.build nothing changes: no endpoint handles and no move', async () => {
    const p = await openArrow(false);
    expect(await ends(p)).toEqual([]);
    expect(await shown(p)).toBe(0);
    await drag(p, { x: 400, y: 300 }, 40, 27);
    expect((await msgs(p)).filter((m) => m.type !== 'select')).toEqual([]);
    await p.close();
  });
});

describe('rotated frames (opts.build)', () => {
  const ARROW = '<svg class="x-arrow" id="arr" data-head="none" viewBox="0 0 424 24" style="position:absolute;left:188px;top:288px;width:424px;height:24px;overflow:visible;rotate:30deg"><line class="shaft" x1="12" y1="12" x2="402" y2="12" stroke="#333" stroke-width="2"/></svg>';
  const shown = (p: Page) => p.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.sage-canvas-overlay .sc-h')).filter((n) => n.style.display !== 'none').length);
  /** Client px of the four corners of a box, found by zero-size probes inside it (so they turn with it). */
  const corners = (p: Page, sel: string) => p.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel)!;
    return [['0', '0'], ['100%', '0'], ['100%', '100%'], ['0', '100%']].map(([l, t]) => {
      const q = document.createElement('i');
      q.style.cssText = `position:absolute;left:${l};top:${t};width:0;height:0;margin:0`;
      el.appendChild(q);
      const r = q.getBoundingClientRect();
      q.remove();
      return [r.left, r.top];
    });
  }, sel);
  const near = (a: number[][], b: number[][]) => a.forEach((c, i) => c.forEach((v, j) => expect(Math.abs(v - b[i]![j]!)).toBeLessThan(0.5)));
  /** Writes the synthetic stage as name with #a turned 30deg and talk.js playing entrance before the canvas script. */
  const withTalk = async (name: string, entrance: string) => {
    const fs = await import('node:fs'), talk = new URL('../src/talk.js', import.meta.url).href;
    const html = fs.readFileSync(path.join(tmp, 'synthetic.html'), 'utf8').replace('<div id="a" style="', '<div id="a" style="rotate:30deg;')
      .replace('<script>', `<script src="${talk}"></script><script>window.T = new Talk({ duration: 3 }); ${entrance}`);
    fs.writeFileSync(path.join(tmp, name), html);
    return path.join(tmp, name);
  };

  it('draws the outline in the rotated frame (own and ancestor rotate) and hides the resize handles', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => {
      document.getElementById('a')!.style.rotate = '30deg';
      document.getElementById('s1')!.insertAdjacentHTML('beforeend', '<div style="rotate:10deg;transform-origin:0 0"><div id="rc" style="position:absolute;left:700px;top:700px;width:150px;height:50px;background:#000;rotate:20deg;transform-origin:10% 90%"></div></div>');
      (window as any).SageCanvas.select('a');
    });
    near(await corners(p, '.sage-canvas-overlay .sc-box'), await corners(p, '#a'));
    expect(await shown(p)).toBe(0);
    await p.evaluate(() => (window as any).SageCanvas.select('rc'));
    near(await corners(p, '.sage-canvas-overlay .sc-box'), await corners(p, '#rc'));
    await p.evaluate(() => { document.getElementById('a')!.style.rotate = '360deg'; (window as any).SageCanvas.select('a'); });
    expect(await shown(p)).toBe(8);
    expect(await p.evaluate(() => document.querySelector<HTMLElement>('.sage-canvas-overlay .sc-box')!.style.transform)).toBe('');
    await p.close();
  });

  it('place keeps the bounding rect of a turned element; placeFrame turns with it', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    const r = await p.evaluate(() => {
      const C = (window as any).SageCanvas, el = document.getElementById('a')!, n = document.createElement('div');
      el.style.rotate = '30deg';
      C.place(n, el);
      const b = C.rectOf(el), placed = [n.style.left, n.style.top, n.style.width, n.style.height].map(parseFloat), plain = n.style.transform;
      C.placeFrame(n, el);
      return { placed, bound: [b.x, b.y, b.w, b.h], plain, framed: n.style.transform };
    });
    near([r.placed], [r.bound]);
    expect(r.plain).toBe('');
    expect(r.framed).toBe('rotate(30deg)');
    await p.close();
  });

  it('frames a plain svg under a turned parent by its own size; an SVG part keeps its bounding box', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    const part = await p.evaluate(() => {
      const geo = 'position:absolute;left:700px;top:700px;width:150px;height:50px';
      document.getElementById('s1')!.insertAdjacentHTML('beforeend', `<div style="rotate:30deg"><svg id="sv" viewBox="0 0 150 50" style="${geo}"><rect id="sr" width="150" height="50" fill="#000"/></svg><div id="twin" style="${geo}"></div></div>`);
      const C = (window as any).SageCanvas;
      C.select('sv');
      return { unit: C.unit(document.getElementById('sv')), turned: C.drawnTurned(document.getElementById('sr')) };
    });
    near(await corners(p, '.sage-canvas-overlay .sc-box'), await corners(p, '#twin'));
    expect(Math.abs(part.unit - 1)).toBeLessThan(1e-6);
    expect(part.turned).toBe(false);
    await p.close();
  });

  it('keeps a rotated x-arrow\'s two endpoint handles and gives it no rotated frame', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate((h) => { document.getElementById('s1')!.insertAdjacentHTML('beforeend', h); (window as any).SageCanvas.select('arr'); }, ARROW);
    const ends = await p.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.sage-canvas-overlay .sc-end')).filter((n) => n.style.display !== 'none').length);
    expect(ends).toBe(2);
    expect(await shown(p)).toBe(0);
    const [box, r] = await p.evaluate(() => [document.querySelector<HTMLElement>('.sage-canvas-overlay .sc-box')!, document.getElementById('arr')!]
      .map((n) => { const b = n.getBoundingClientRect(); return [b.left, b.top, b.width, b.height, getComputedStyle(n).transform]; }));
    expect(box![4]).toBe('none');
    near([box!.slice(0, 4) as number[]], [r!.slice(0, 4) as number[]]);
    await p.close();
  });

  it('info reports the element\'s own rotate in degrees under opts.build', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { document.getElementById('a')!.style.rotate = '30deg'; document.getElementById('b')!.style.rotate = '-0.125turn'; });
    expect(await p.evaluate(() => (window as any).SageCanvas.info('a').rotate)).toBe(30);
    expect(await p.evaluate(() => (window as any).SageCanvas.info('b').rotate)).toBe(-45);
    expect(await p.evaluate(() => (window as any).SageCanvas.info('h').rotate)).toBe(0);
    await p.close();
    const q = await open(path.join(tmp, 'synthetic.html'));
    expect(await q.evaluate(() => (window as any).SageCanvas.info('a'))).not.toHaveProperty('rotate');
    await q.close();
  });

  it('composes with B.in: an inline rotate:30deg stays 30deg mid-entrance and at rest', async () => {
    const p = await open(await withTalk('rotated-in.html', "T.in('#a', 0.5, { dur: 1 });"), { build: true });
    const at = (t: number) => p.evaluate((t) => {
      (window as any).T.seek(t);
      const el = document.getElementById('a')!, cs = getComputedStyle(el);
      return { rotate: cs.rotate, moving: cs.transform !== 'none' && cs.transform !== 'matrix(1, 0, 0, 1, 0, 0)', info: (window as any).SageCanvas.info('a').rotate };
    }, t);
    expect(await at(1)).toEqual({ rotate: '30deg', moving: true, info: 30 });
    expect(await at(3)).toEqual({ rotate: '30deg', moving: false, info: 30 });
    await p.close();
  });

  it('folds the element\'s own scale into the frame: mid B.in with scale, a scale key, a transform', async () => {
    const p = await open(await withTalk('rotated-scale.html', "T.in('#a', 0.5, { dur: 1, scale: 0.3 });"), { build: true });
    await p.evaluate(() => { (window as any).T.seek(0.8); (window as any).SageCanvas.select('a'); });
    near(await corners(p, '.sage-canvas-overlay .sc-box'), await corners(p, '#a'));
    for (const css of ['scale:1.5', 'transform:scale(0.5)']) {
      await p.evaluate((css) => { (window as any).T.seek(3); document.getElementById('b')!.style.cssText += `;rotate:30deg;${css}`; (window as any).SageCanvas.select('b'); }, css);
      near(await corners(p, '.sage-canvas-overlay .sc-box'), await corners(p, '#b'));
    }
    await p.close();
  });

  it('turns with an ancestor transform rotate, and ignores rotate where it has no effect', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend', '<div style="position:absolute;left:1000px;top:500px;transform:rotate(20deg)"><div id="anc" style="position:absolute;left:0;top:0;width:200px;height:100px;rotate:10deg"></div></div>'
      + '<p style="position:absolute;left:100px;top:600px;font-size:40px">word <span id="sp" style="rotate:30deg">inline</span> more</p><div id="x3" style="position:absolute;left:100px;top:800px;width:200px;height:100px;rotate:x 60deg"></div>'));
    await p.evaluate(() => (window as any).SageCanvas.select('anc'));
    near(await corners(p, '.sage-canvas-overlay .sc-box'), await corners(p, '#anc'));
    for (const id of ['sp', 'x3']) {
      const r = await p.evaluate((id) => {
        const C = (window as any).SageCanvas, box = document.querySelector<HTMLElement>('.sage-canvas-overlay .sc-box')!;
        C.select(id);
        const a = box.getBoundingClientRect(), b = document.getElementById(id)!.getBoundingClientRect();
        return { transform: box.style.transform, rotate: C.info(id).rotate, d: Math.max(Math.abs(a.left - b.left), Math.abs(a.width - b.width), Math.abs(a.height - b.height)) };
      }, id);
      expect(r).toEqual({ transform: '', rotate: 0, d: expect.any(Number) });
      expect(r.d).toBeLessThan(0.5);
    }
    await p.close();
  });
});

describe('rotate handle (opts.build)', () => {
  const C = (p: Page, fn: string, ...args: unknown[]) => p.evaluate(([fn, args]) => (window as any).SageCanvas[fn as string](...(args as unknown[])), [fn, args] as const);
  /** The rotate handle's client centre, or null while it is hidden. */
  const rot = (p: Page) => p.evaluate(() => {
    const n = document.querySelector<HTMLElement>('.sage-canvas-overlay .sc-rot');
    if (!n || n.style.display === 'none') return null;
    const r = n.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  const rotates = async (p: Page) => (await msgs(p)).filter((m) => m.type === 'rotate');
  /** Presses the handle and moves the pointer to `deg` (clockwise from up) about #b's centre (750, 500). */
  async function turn(p: Page, deg: number, { key, release = true }: { key?: string; release?: boolean } = {}) {
    const h = (await rot(p))!, t = (deg * Math.PI) / 180;
    await p.mouse.move(h.x, h.y);
    await p.mouse.down();
    if (key) await p.keyboard.down(key);
    await p.mouse.move(750 + 200 * Math.sin(t), 500 - 200 * Math.cos(t), { steps: 4 });
    if (!release) return;
    await p.mouse.up();
    if (key) await p.keyboard.up(key);
  }
  const openB = async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'select', 'b');
    await msgs(p);
    return p;
  };

  it('sits above the top edge; Shift gives 15 degree steps, shown in the HUD', async () => {
    const p = await openB();
    const h = (await rot(p))!;
    expect(h.x).toBeCloseTo(750, 0);
    expect(h.y).toBeLessThan(400);
    await turn(p, 37, { key: 'Shift', release: false });
    expect(await p.evaluate(() => [document.getElementById('b')!.style.rotate, document.querySelector('.sage-canvas-overlay .sc-hud')!.textContent])).toEqual(['30deg', '30°']);
    await p.mouse.up();
    await p.keyboard.up('Shift');
    expect(await rotates(p)).toEqual([{ type: 'rotate', id: 'b', rotate: 30 }]);
    await turn(p, -100, { key: 'Shift' });
    expect(await rotates(p)).toEqual([{ type: 'rotate', id: 'b', rotate: -105 }]);
    await p.close();
  });

  it('snaps to 90 within 4 degrees unless the noSnapKey is held; normalises past 180', async () => {
    const p = await openB();
    await turn(p, 93);
    expect(await rotates(p)).toEqual([{ type: 'rotate', id: 'b', rotate: 90 }]);
    await turn(p, 93, { key: 'Meta' });
    expect(await rotates(p)).toEqual([{ type: 'rotate', id: 'b', rotate: 93 }]);
    await turn(p, 200);
    expect(await rotates(p)).toEqual([{ type: 'rotate', id: 'b', rotate: -160 }]);
    await p.close();
  });

  it('Escape during the drag restores the style attribute exactly and posts nothing', async () => {
    const p = await openB();
    const before = await p.evaluate(() => document.getElementById('b')!.getAttribute('style'));
    await turn(p, 50, { release: false });
    expect(await p.evaluate(() => document.getElementById('b')!.style.rotate)).toBe('50deg');
    await p.keyboard.press('Escape');
    expect(await p.evaluate(() => document.getElementById('b')!.getAttribute('style'))).toBe(before);
    await p.mouse.up();
    expect(await rotates(p)).toEqual([]);
    expect(await C(p, 'selection')).toBe('b');
    await p.close();
  });

  it('restores the style attribute after a drag back to its start and when the canvas turns off', async () => {
    const p = await openB();
    const style = () => p.evaluate(() => document.getElementById('b')!.getAttribute('style'));
    const before = await style();
    await turn(p, 45, { release: false });
    await p.mouse.move(750, 300, { steps: 4 });
    await p.mouse.up();
    expect([await rotates(p), await style()]).toEqual([[], before]);
    await turn(p, 45, { release: false });
    await C(p, 'disable');
    expect(await style()).toBe(before);
    await p.mouse.up();
    await p.close();
  });

  it('posts rotate 0 over a stylesheet rotation, so the preview matches the file', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { document.head.insertAdjacentHTML('beforeend', '<style>#b{rotate:30deg}</style>'); (window as any).SageCanvas.select('b'); });
    await msgs(p);
    await turn(p, 2);
    expect(await rotates(p)).toEqual([{ type: 'rotate', id: 'b', rotate: 0 }]);
    expect(await p.evaluate(() => getComputedStyle(document.getElementById('b')!).rotate)).toBe('0deg');
    await p.close();
  });

  it('posts rotate null at 0', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { document.getElementById('b')!.style.rotate = '30deg'; (window as any).SageCanvas.select('b'); });
    await msgs(p);
    const h = (await rot(p))!;
    expect(h.x).toBeGreaterThan(750); // turned with the frame
    await turn(p, 2);
    expect(await rotates(p)).toEqual([{ type: 'rotate', id: 'b', rotate: null }]);
    await p.close();
  });

  it('has no handle for an unmovable element or without opts.build', async () => {
    const p = await openB();
    await C(p, 'select', 'inner');
    expect(await rot(p)).toBeNull();
    expect((await C(p, 'info', 'inner')).rotatable).toBe(false);
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend', '<p style="position:absolute;left:0;top:0">aa <span id="sp" style="position:relative">word</span></p>'));
    await C(p, 'select', 'sp');
    expect([await rot(p), (await C(p, 'info', 'sp')).rotatable]).toEqual([null, false]);
    await p.close();
    const q = await open(path.join(tmp, 'synthetic.html'));
    await C(q, 'select', 'b');
    expect(await rot(q)).toBeNull();
    await q.close();
  });

  it('is not offered for an x-arrow or with C.nodes set', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend', '<svg class="x-arrow" id="arr" viewBox="0 0 424 24" style="position:absolute;left:188px;top:288px;width:424px;height:24px"><line class="shaft" x1="12" y1="12" x2="402" y2="12" stroke="#333" stroke-width="2"/></svg>'));
    await C(p, 'select', 'arr');
    expect(await rot(p)).toBeNull();
    expect((await C(p, 'info', 'arr')).rotatable).toBe(false);
    expect((await C(p, 'info', 'b')).rotatable).toBe(true);
    // Node mode is entered after the select, since select() clears C.nodes for another key (C2.12).
    // No update() here: drawing node handles on a div would need getScreenCTM.
    const inNodes = await p.evaluate(() => {
      const S = (window as any).SageCanvas;
      S.select('b');
      S.nodes = { key: 'b', attr: 'd', sel: null };
      return S.rotatable(S.el('b'));
    });
    expect(inNodes).toBe(false);
    expect((await C(p, 'info', 'b')).rotatable).toBe(false);
    await p.close();
  });

  it('gives an outermost svg the handle, but not an SVG part or anything inside an entered drawing', async () => {
    const p = await open(path.join(tmp, 'diagram.html'), { build: true, diagram: true });
    await C(p, 'select', 'bare');
    expect(await rot(p)).not.toBeNull();
    expect((await C(p, 'info', 'bare')).rotatable).toBe(true);
    await C(p, 'select', 'dia>svg>g>rect');
    expect(await rot(p)).toBeNull();
    expect((await C(p, 'info', 'dia>svg>g>rect')).rotatable).toBe(false);
    await p.evaluate(() => document.getElementById('bare')!.insertAdjacentHTML('beforeend', '<foreignObject width="50" height="50"><div id="fod" style="position:absolute;width:20px;height:20px"></div></foreignObject>'));
    expect((await C(p, 'info', 'fod')).rotatable).toBe(false);
    expect(await C(p, 'enterDiagram', 'bare')).toBe(true);
    expect((await C(p, 'info', 'bare')).rotatable).toBe(false);
    await C(p, 'select', 'bare>rect');
    expect(await rot(p)).toBeNull();
    await p.close();
  });
});

describe('rotating a set (opts.build)', () => {
  const C = (p: Page, fn: string, ...args: unknown[]) => p.evaluate(([fn, args]) => (window as any).SageCanvas[fn as string](...(args as unknown[])), [fn, args] as const);
  const rot = (p: Page) => p.evaluate(() => {
    const n = document.querySelector<HTMLElement>('.sage-canvas-overlay .sc-rot');
    if (!n || n.style.display === 'none') return null;
    const r = n.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  const posted = async (p: Page) => (await msgs(p)).filter((m) => m.type === 'rotateMany' || m.type === 'rotate');
  /** The rotate of every item the set's rotateMany messages carried. */
  const angles = async (p: Page) => (await posted(p)).flatMap((m) => (m.items as { rotate: number }[]).map((it) => it.rotate));
  const styles = (p: Page) => p.evaluate(() => ['a', 'b'].map((id) => document.getElementById(id)!.getAttribute('style')));
  /** Presses the union handle and moves to `deg` (clockwise from up) about the union centre of #a and #b (500, 350). */
  async function turn(p: Page, deg: number, { key, release = true }: { key?: string; release?: boolean } = {}) {
    const h = (await rot(p))!, t = (deg * Math.PI) / 180;
    await p.mouse.move(h.x, h.y);
    await p.mouse.down();
    if (key) await p.keyboard.down(key);
    await p.mouse.move(500 + 300 * Math.sin(t), 350 - 300 * Math.cos(t), { steps: 4 });
    if (!release) return;
    await p.mouse.up();
    if (key) await p.keyboard.up(key);
  }
  const openAB = async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['a', 'b']);
    await msgs(p);
    return p;
  };

  it('turns both members about the union centre by 90 degrees into one rotateMany', async () => {
    const p = await openAB();
    const h = (await rot(p))!;
    expect(h.x).toBeCloseTo(500, 0);
    expect(h.y).toBeLessThan(100);
    await turn(p, 90, { release: false });
    const centres = await p.evaluate(() => ['a', 'b'].map((id) => {
      const r = document.getElementById(id)!.getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
    }));
    expect(centres).toEqual([[700, 50], [350, 600]]);
    await p.mouse.up();
    expect(await posted(p)).toEqual([{ type: 'rotateMany', items: [{ id: 'a', left: 600, top: 0, rotate: 90 }, { id: 'b', left: 200, top: 500, rotate: 90 }] }]);
    await p.close();
  });

  it('snaps the delta as the single handle does: right angles, Shift steps, the noSnapKey', async () => {
    const p = await openAB();
    await turn(p, 93);
    expect(await angles(p)).toEqual([90, 90]);
    await p.close();
    const q = await openAB();
    await turn(q, 37, { key: 'Shift' });
    expect(await angles(q)).toEqual([30, 30]);
    await q.close();
    const r = await openAB();
    await turn(r, 93, { key: 'Meta' });
    expect(await angles(r)).toEqual([93, 93]);
    await r.close();
  });

  it('Escape restores both inline styles exactly and posts nothing', async () => {
    const p = await openAB();
    const before = await styles(p);
    await turn(p, 50, { release: false });
    expect(await p.evaluate(() => document.getElementById('a')!.style.rotate)).toBe('50deg');
    await p.keyboard.press('Escape');
    expect(await styles(p)).toEqual(before);
    await p.mouse.up();
    expect(await posted(p)).toEqual([]);
    await p.close();
  });

  const centres = (p: Page) => p.evaluate(() => ['a', 'b'].map((id) => {
    const r = document.getElementById(id)!.getBoundingClientRect();
    return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
  }));
  it('turns members of a turned parent about the union centre, with left/top in the parent frame', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => {
      const P = document.createElement('div');
      P.id = 'P';
      P.style.cssText = 'position:absolute;left:0;top:0;width:1000px;height:700px;rotate:180deg';
      document.getElementById('s1')!.prepend(P);
      P.append(document.getElementById('a')!, document.getElementById('b')!);
    });
    await C(p, 'selectMany', ['a', 'b']);
    await msgs(p);
    await turn(p, 90);
    expect(await centres(p)).toEqual([[300, 650], [650, 100]]);
    expect(await posted(p)).toEqual([{ type: 'rotateMany', items: [{ id: 'a', left: 600, top: 0, rotate: 90 }, { id: 'b', left: 200, top: 500, rotate: 90 }] }]);
    await p.close();
  });

  it('keeps a member with a corner transform-origin on its turned centre', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { document.getElementById('a')!.style.transformOrigin = '0 0'; });
    await C(p, 'selectMany', ['a', 'b']);
    await msgs(p);
    await turn(p, 90);
    expect(await centres(p)).toEqual([[700, 50], [350, 600]]);
    const [a] = (await posted(p))[0]!.items as { left: number; top: number }[];
    expect([a!.left, a!.top]).toEqual([750, -50]);
    await p.close();
  });

  it('shows no union handle when a member is an x-arrow', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => document.getElementById('s1')!.insertAdjacentHTML('beforeend', '<svg class="x-arrow" id="arr" viewBox="0 0 424 24" style="position:absolute;left:188px;top:288px;width:424px;height:24px"><line class="shaft" x1="12" y1="12" x2="402" y2="12" stroke="#333" stroke-width="2"/></svg>'));
    await C(p, 'selectMany', ['b', 'arr']);
    expect(await rot(p)).toBeNull();
    await C(p, 'selectMany', ['a', 'b']);
    expect(await rot(p)).not.toBeNull();
    await p.close();
  });
});

describe('preview (opts.build)', () => {
  const FADE = { fn: 'anim', at: 0, dur: 1, kf: [{ opacity: 0 }, { opacity: 1 }], ease: 'linear', kind: 'entrance', rel: ['opacity'] };
  const SPIN = { fn: 'anim', at: 0, dur: 1, kf: [{ rotate: '0deg', scale: 1 }, { rotate: '360deg', scale: 1.5 }], ease: 'linear', kind: 'emphasis', rel: ['rotate', 'scale'] };
  const preview = (p: Page, key: string, calls: unknown[], opts = {}) =>
    p.evaluate(([k, c, o]) => (window as any).SageCanvas.preview(k, c, o), [key, calls, opts] as const);
  /** Pauses the preview at `ms` and reads a computed property of the element. */
  const sample = (p: Page, key: string, prop: string, ms: number) => p.evaluate(([k, prop, ms]) => {
    const C = (window as any).SageCanvas;
    for (const a of C.previewing.anims) { a.pause(); a.currentTime = ms; }
    return (getComputedStyle(C.el(k)) as any)[prop];
  }, [key, prop, ms] as const);
  const stop = (p: Page) => p.evaluate(() => (window as any).SageCanvas.stopPreview());
  const overlayShown = (p: Page) => p.evaluate(() => (document.querySelector('.sage-canvas-overlay') as HTMLElement).style.display !== 'none');

  it('animates the opacity scaled by the inline opacity, hides the overlay, and restores the computed style on stop', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { document.getElementById('a')!.style.opacity = '0.5'; });
    expect(await preview(p, 'a', [FADE])).toBe(true);
    expect(await msgs(p)).toEqual([{ type: 'preview', state: 'playing' }]);
    expect(await overlayShown(p)).toBe(false);
    expect(+await sample(p, 'a', 'opacity', 0)).toBeCloseTo(0);
    expect(+await sample(p, 'a', 'opacity', 500)).toBeCloseTo(0.25);
    expect(+await sample(p, 'a', 'opacity', 999)).toBeCloseTo(0.5, 2);
    expect(await stop(p)).toBe(true);
    expect(await msgs(p)).toEqual([{ type: 'preview', state: 'stopped' }]);
    expect(await p.evaluate(() => getComputedStyle(document.getElementById('a')!).opacity)).toBe('0.5');
    expect(await overlayShown(p)).toBe(true);
    await p.close();
  });

  it('spin on an element rotated 15deg starts at 15deg and ends there; scale multiplies the inline scale', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { const s = document.getElementById('b')!.style; s.rotate = '15deg'; s.scale = '2'; });
    await preview(p, 'b', [SPIN]);
    expect(await sample(p, 'b', 'rotate', 0)).toBe('15deg');
    expect(parseFloat(await sample(p, 'b', 'rotate', 500))).toBeCloseTo(195);
    expect(await sample(p, 'b', 'scale', 0)).toBe('2');
    const last = await p.evaluate(() => { const k = (window as any).SageCanvas.previewing.anims[0].effect.getKeyframes().at(-1); return [k.rotate, k.scale]; });
    expect(last).toEqual(['375deg', '3']);
    await p.evaluate(() => { for (const a of (window as any).SageCanvas.previewing.anims) a.finish(); });
    await p.waitForFunction(() => !(window as any).SageCanvas.previewing);
    expect(await msgs(p)).toEqual([{ type: 'preview', state: 'playing' }, { type: 'preview', state: 'stopped' }]);
    expect(await p.evaluate(() => [getComputedStyle(document.getElementById('b')!).rotate, getComputedStyle(document.getElementById('b')!).scale])).toEqual(['15deg', '2']);
    // the axis form of a z rotation composes too; no inline scale keeps the keyframe scale
    await p.evaluate(() => { const s = document.getElementById('b')!.style; s.rotate = '0 0 1 15deg'; s.scale = ''; });
    await preview(p, 'b', [SPIN]);
    expect(await sample(p, 'b', 'rotate', 0)).toBe('15deg');
    expect(await sample(p, 'b', 'scale', 0)).toBe('1');
    await stop(p);
    await p.close();
  });

  it('opacity is relative only for numeric entrance or emphasis values, as in the runtime', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { document.getElementById('a')!.style.opacity = '0.5'; });
    const first = (call: unknown) => p.evaluate((c) => {
      const C = (window as any).SageCanvas;
      C.preview('a', [c]);
      const f = C.previewing.anims[0].effect.getKeyframes()[0].opacity;
      C.stopPreview();
      return f;
    }, call);
    expect(await first({ ...FADE, kind: 'exit', kf: [{ opacity: 1 }, { opacity: 0 }] })).toBe('1');
    expect(await first({ ...FADE, kind: 'emphasis', kf: [{ opacity: '100%' }, { opacity: '40%' }] })).toBe('1');
    await p.close();
  });

  it('a staggered sub target shows its first keyframe during its delay', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await preview(p, 'card', [{ ...FADE, sub: ' > div', dur: 0.5, stagger: 0.2 }]);
    const third = () => p.evaluate(() => getComputedStyle(document.querySelector('#card > .dsc')!).opacity);
    await sample(p, 'card', 'opacity', 50);
    expect(await third()).toBe('0'); // fill none would show its own style (1) until 400 ms
    await stop(p);
    expect(await third()).toBe('1');
    // a sub with no leading combinator compounds on the element itself, as sel + sub at runtime
    await p.evaluate(() => document.getElementById('card')!.classList.add('w'));
    expect(await preview(p, 'card', [{ ...FADE, sub: '.w' }])).toBe(true);
    expect(await p.evaluate(() => (window as any).SageCanvas.previewing.anims[0].effect.target.id)).toBe('card');
    await stop(p);
    await p.close();
  });

  it('refuses mid-drag, so the drag still posts its move and clears its HUD', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    const from = await at(p, 200, 150), k = await p.evaluate(() => document.querySelector('.stage')!.getBoundingClientRect().width / 1920);
    await p.mouse.move(from.x, from.y);
    await p.mouse.down();
    await p.mouse.move(from.x + 100 * k, from.y + 80 * k, { steps: 3 });
    expect(await preview(p, 'a', [FADE])).toBe(false);
    await p.mouse.up();
    expect((await msgs(p)).filter((m) => m.type === 'move' || m.type === 'preview')).toEqual([{ type: 'move', id: 'a', left: 200, top: 180 }]);
    expect(await p.evaluate(() => (document.querySelector('.sc-hud') as HTMLElement | null)?.style.display ?? 'none')).toBe('none');
    await p.close();
  });

  it('refuses while text is edited and posts nothing', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => (window as any).SageCanvas.beginText('h', 'all'));
    await p.keyboard.type('x');
    await allMsgs(p);
    expect(await preview(p, 'a', [{ ...FADE, ease: 'springy' }])).toBe(false);
    expect(await preview(p, 'a', [FADE])).toBe(false);
    expect(await msgs(p)).toEqual([]); // a late format report from the typing is not a write
    await p.close();
  });

  it('a data-a element before its entrance previews to opacity 1, and the film time is unchanged (compiled ISSTA)', async () => {
    const p = await open(path.join(tmp, 'build/index.html'), { build: true });
    await p.evaluate(() => (window as any).T.seek(0));
    const before = () => p.evaluate(() => [(window as any).T.t, (window as any).T.playing, getComputedStyle(document.getElementById('c1-eye')!).opacity]);
    expect(await before()).toEqual([0, false, '0']);
    await preview(p, 'c1-eye', [FADE]);
    expect(+await sample(p, 'c1-eye', 'opacity', 500)).toBeCloseTo(0.5);
    expect(+await sample(p, 'c1-eye', 'opacity', 999)).toBeCloseTo(1, 2);
    await stop(p);
    expect(await before()).toEqual([0, false, '0']);
    await p.close();
  });

  it('a call that cannot animate (bad easing or sub) leaves nothing running and returns false', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    const PULSE = { fn: 'anim', at: 0, dur: 5, kf: [{ scale: 1 }, { scale: 2 }], rel: ['scale'] };
    for (const bad of [{ ...PULSE, ease: 'springy' }, { ...PULSE, ease: 'constructor' }, { ...PULSE, sub: ' >>> x' }]) {
      expect(await preview(p, 'a', [FADE, bad])).toBe(false);
      expect(await p.evaluate(() => [(window as any).SageCanvas.previewing, document.getElementById('a')!.getAnimations().length])).toEqual([null, 0]);
    }
    expect(await overlayShown(p)).toBe(true);
    expect((await msgs(p)).filter((m) => m.type === 'preview')).toEqual([]);
    await p.close();
  });

  it('keeps the selection and reports no rect while a fade-out preview runs and the film renders', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => (window as any).SageCanvas.select('b'));
    await preview(p, 'b', [{ ...FADE, kf: [{ opacity: 1 }, { opacity: 0 }] }, SPIN]);
    expect(+await sample(p, 'b', 'opacity', 999)).toBeLessThan(0.05);
    await allMsgs(p);
    await p.evaluate(() => (window as any).SageCanvas.rendered());
    await p.waitForTimeout(50);
    expect(await p.evaluate(() => (window as any).SageCanvas.sel)).toBe('b');
    expect((await allMsgs(p)).filter((m) => m.type === 'rect')).toEqual([]); // no animated bbox
    await stop(p);
    await p.close();
  });

  it('a pointer press or a key stops it; loop restarts it; without opts.build it does nothing', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await preview(p, 'a', [FADE]);
    await p.keyboard.press('Shift');
    expect(await p.evaluate(() => (window as any).SageCanvas.previewing)).toBeNull();
    await preview(p, 'a', [FADE]);
    const pt = await at(p, 50, 1000);
    await p.mouse.move(pt.x, pt.y);
    await p.mouse.down();
    await p.mouse.up();
    expect(await p.evaluate(() => (window as any).SageCanvas.previewing)).toBeNull();
    expect((await msgs(p)).filter((m) => m.type === 'preview').map((m) => m.state)).toEqual(['playing', 'stopped', 'playing', 'stopped']);
    await preview(p, 'a', [{ ...FADE, dur: 0.05 }], { loop: true });
    await p.waitForTimeout(250);
    expect(await p.evaluate(() => (window as any).SageCanvas.previewing?.anims[0].playState)).toBe('running');
    await stop(p);
    await p.close();
    const q = await open(path.join(tmp, 'synthetic.html'));
    expect(await preview(q, 'a', [FADE])).toBe(false);
    expect(await msgs(q)).toEqual([]);
    await q.close();
  });
});
