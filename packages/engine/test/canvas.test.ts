// canvas.js in Playwright WebKit or Chromium (PLAN 12.4): hit testing, drag with and without snapping,
// resize keeping the opposite edge, in-place text commit/cancel/refusal, keyboard-only
// operation, and the exact messages the host receives. A synthetic stage gives exact geometry;
// the compiled ISSTA fixture checks hit testing against real motion and text.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const SRC = path.join(REPO, 'packages/engine/src');
const CANVAS_JS = path.join(SRC, 'canvas.js');
const run = promisify(execFile);
/**
 * The engine the overlay is tested in: WebKit (the Mac app's WKWebView) by default on macOS,
 * Chromium (the Linux app's Electron) elsewhere. SAGE_CANVAS_BROWSER picks one explicitly.
 */
const ENGINE = process.env.SAGE_CANVAS_BROWSER ?? (process.platform === 'darwin' ? 'webkit' : 'chromium');

type Msg = Record<string, unknown> & { type: string };
let browser: Browser;
let tmp = '';

const SYNTHETIC = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${path.join(SRC, 'talk.css')}">
<style>body{font-size:16px}</style></head><body>
<div class="film"><div class="stage">
  <div class="scene" id="s1">
    <div id="a" style="position:absolute;left:100px;top:100px;width:200px;height:100px;background:#c33"></div>
    <div id="b" style="position:absolute;left:600px;top:400px;width:300px;height:200px;background:#33c"></div>
    <div id="ghost" style="position:absolute;left:100px;top:100px;width:200px;height:100px;opacity:0;background:#3c3"></div>
    <h1 id="h" style="position:absolute;left:1000px;top:700px;font-size:60px;margin:0">Hello <b>bold</b> world</h1>
    <p id="p" style="position:absolute;left:1000px;top:500px;font-size:40px;font-weight:400;margin:0">plain words here</p>
    <div id="blk" style="position:absolute;left:1000px;top:900px"><p style="margin:0">block child</p></div>
    <div id="card" style="position:absolute;left:1500px;top:450px;width:360px;height:260px;background:#eee;font-size:40px;line-height:50px"><div class="cap">PDF</div><div class="ttl">Card title</div><div class="dsc">Card <b>125</b> text</div></div>
    <div style="position:absolute;left:1400px;top:300px"><span id="inner">static child</span></div>
    <div id="wrap" style="position:absolute;left:100px;top:600px;width:300px;height:100px"><span data-a>hidden</span></div>
  </div>
  <div id="black" style="position:absolute;inset:0;background:#000;opacity:0"></div>
</div></div>
<script>
  const stage = document.querySelector('.stage');
  const fit = () => { const s = Math.min(innerWidth / 1920, innerHeight / 1080); stage.style.transform = 'translate(-50%,-50%) scale(' + s + ')'; };
  fit(); addEventListener('resize', fit);
  window.__clicks = 0; stage.addEventListener('click', () => window.__clicks++);
</script></body></html>`;

// An undrawn line icon over a box (B.draw hides a line it has not drawn yet behind a dash
// offset), and a title in the page flow of a centred column.
const FLOW = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${path.join(SRC, 'talk.css')}">
<style>body{font-size:16px} #icon path{fill:none;stroke:#09f;stroke-width:4}</style></head><body>
<div class="film"><div class="stage">
  <div class="scene" id="s1">
    <div id="under" style="position:absolute;left:100px;top:100px;width:400px;height:400px;background:#c33"></div>
    <div id="icon" style="position:absolute;left:100px;top:100px;width:400px;height:400px"><svg viewBox="0 0 100 100" style="width:100%;height:100%">
      <path id="line" d="M 0 50 L 100 50" style="stroke-dasharray:100 200;stroke-dashoffset:100"/></svg></div>
    <div id="col" style="position:absolute;left:800px;top:300px;width:800px;display:flex;flex-direction:column;align-items:center">
      <h1 id="flow" style="margin:0;font-size:60px">In the flow</h1>
      <p id="flow2" style="margin:20px 0 0;font-size:30px">Below it</p>
    </div>
  </div>
</div></div>
<script>
  const stage = document.querySelector('.stage');
  const fit = () => { const s = Math.min(innerWidth / 1920, innerHeight / 1080); stage.style.transform = 'translate(-50%,-50%) scale(' + s + ')'; };
  fit(); addEventListener('resize', fit);
</script></body></html>`;

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-canvas-'));
  fs.writeFileSync(path.join(tmp, 'synthetic.html'), SYNTHETIC);
  fs.writeFileSync(path.join(tmp, 'flow.html'), FLOW);
  await run(process.execPath, [path.join(REPO, 'packages/core/src/cli.ts'), 'build', path.join(REPO, 'fixtures/issta26'), '--out', path.join(tmp, 'build')]);
  browser = await (ENGINE === 'chromium' ? chromium : webkit).launch();
});
afterAll(async () => {
  await browser?.close();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** Opens a page with canvas.js enabled; messages are collected in window.__msgs. */
async function open(file: string, { width = 1920, height = 1080, build = false } = {}): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto('file://' + file);
  await page.waitForFunction(() => !!document.querySelector('.stage'));
  if (file.includes('/build/')) await page.waitForFunction(() => !!(window as any).T?.cps?.length);
  await page.addScriptTag({ path: CANVAS_JS });
  await page.evaluate((build) => {
    (window as any).__msgs = [];
    (window as any).SageCanvas.enable({ post: (m: unknown) => (window as any).__msgs.push(m), nudgeDelay: 50, ...(build ? { build } : {}) });
  }, build);
  return page;
}
/** The edit messages since the last call (rect/editing/format updates for the host's format bar left out). */
const msgs = async (p: Page): Promise<Msg[]> => (await allMsgs(p)).filter((m) => !['rect', 'editing', 'format'].includes(m.type));
const allMsgs = (p: Page): Promise<Msg[]> => p.evaluate(() => (window as any).__msgs.splice(0));
/** A select message's fields other than rect and text, which depend on layout and fonts. */
const sel = (m: Msg | undefined) => { if (!m) return m; const { rect, text, ...rest } = m; return rest; };
const hit = (p: Page, x: number, y: number) => p.evaluate(([x, y]) => (window as any).SageCanvas.hitTest(x, y), [x, y] as const);
/** Client point of a stage point. */
const at = (p: Page, x: number, y: number) => p.evaluate(([x, y]) => {
  const r = document.querySelector('.stage')!.getBoundingClientRect(), k = r.width / 1920;
  return { x: r.left + x * k, y: r.top + y * k };
}, [x, y] as const);
async function drag(p: Page, from: { x: number; y: number }, dx: number, dy: number, meta = false) {
  if (meta) await p.keyboard.down('Meta');
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  await p.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 3 });
  await p.mouse.move(from.x + dx, from.y + dy, { steps: 3 });
  await p.mouse.up();
  if (meta) await p.keyboard.up('Meta');
}
const handle = (p: Page, h: string) => p.evaluate((h) => {
  const r = document.querySelector(`.sage-canvas-overlay .sc-h[data-h="${h}"]`)!.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}, h);
const style = (p: Page, id: string) => p.evaluate((id) => {
  const s = document.getElementById(id)!.style;
  return { left: s.left, top: s.top, width: s.width, height: s.height };
}, id);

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
    expect(sel(m)).toEqual({ type: 'select', id: 'a', tag: 'div', left: 100, top: 100, width: 200, height: 100, fontSize: 16, movable: true, locked: false, editable: false, html: null, src: null, name: null });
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
    expect(m.map(sel)).toEqual([{ type: 'select', id: 'inner', tag: 'span', left: 0, top: 0, width: expect.any(Number), height: expect.any(Number), fontSize: 16, movable: false, locked: false, editable: true, html: 'static child', src: null, name: null }]);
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

describe('marquee and selectAll (opts.build)', () => {
  const C = (p: Page, fn: string, ...args: unknown[]) => p.evaluate(([fn, args]) => (window as any).SageCanvas[fn as string](...(args as unknown[])), [fn, args] as const);
  const ids = (m: Msg | undefined) => m && { type: m.type, id: m.id, ids: m.ids };
  /** Drags over the stage from one stage point to another, holding `key`. */
  async function marquee(p: Page, x0: number, y0: number, x1: number, y1: number, key?: string) {
    const a = await at(p, x0, y0), b = await at(p, x1, y1);
    if (key) await p.keyboard.down(key);
    await drag(p, a, b.x - a.x, b.y - a.y);
    if (key) await p.keyboard.up(key);
  }
  const mqShown = (p: Page) => p.evaluate(() => (document.querySelector('.sage-canvas-overlay .sc-mq') as HTMLElement).style.display);

  it('selects the outermost objects the marquee fully contains', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await marquee(p, 50, 50, 950, 650); // #a and #b inside; #wrap reaches y 700; #ghost does not show
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'selection', id: 'a', ids: ['a', 'b'] }]);
    expect(await mqShown(p)).toBe('none');
    await marquee(p, 50, 50, 800, 650); // #b sticks out: only #a
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'select', id: null, ids: undefined }, { type: 'select', id: 'a', ids: ['a'] }]);
    await marquee(p, 1450, 420, 1900, 750); // #card, not its titles
    expect((await msgs(p)).map(ids).at(-1)).toEqual({ type: 'select', id: 'card', ids: ['card'] });
    await p.close();
  });

  it('adds to the selection with Shift', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'select', 'h');
    await msgs(p);
    await marquee(p, 50, 50, 350, 250, 'Shift');
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'selection', id: 'a', ids: ['h', 'a'] }]);
    await marquee(p, 50, 50, 350, 250, 'Shift'); // nothing new: no message
    expect(await msgs(p)).toEqual([]);
    await marquee(p, 550, 350, 950, 650, 'Shift');
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'selection', id: 'b', ids: ['h', 'a', 'b'] }]);
    await p.close();
  });

  it('deselects on a 2 px drag over empty stage instead of drawing a marquee', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['a', 'b'], { silent: true });
    await drag(p, await at(p, 50, 50), 2, 0);
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'select', id: null, ids: undefined }]);
    expect(await C(p, 'items')).toEqual([]);
    expect(await mqShown(p)).toBe('none');
    const a = await at(p, 50, 50);
    for (const [dx, shown] of [[2, 'none'], [20, 'block']] as const) { // the threshold holds mid-drag
      await p.mouse.move(a.x, a.y);
      await p.mouse.down();
      await p.mouse.move(a.x + dx, a.y, { steps: 2 });
      expect(await mqShown(p)).toBe(shown);
      await p.mouse.up();
      expect(await mqShown(p)).toBe('none');
    }
    await p.close();
  });

  it('a Shift marquee drops set members gone from the DOM', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, 'selectMany', ['h', 'p'], { silent: true });
    await p.evaluate(() => document.getElementById('p')!.remove());
    await marquee(p, 50, 50, 350, 250, 'Shift');
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'selection', id: 'a', ids: ['h', 'a'] }]);
    await p.close();
  });

  it('selects only outermost objects: a marquee over part of a group selects nothing in it', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { document.querySelector('#card .ttl')!.id = 'ttl'; });
    await marquee(p, 1450, 480, 1950, 570); // only the card's titled child
    expect(await msgs(p)).toEqual([]);
    await marquee(p, 1450, 420, 1900, 750); // the whole card: the card, not its titled child
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'select', id: 'card', ids: ['card'] }]);
    expect((await C(p, 'selectAll')).ids).not.toContain('ttl');
    await p.close();
  });

  it('a marquee released outside the stage lets no click reach the stage', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { width: 2400, build: true });
    await p.evaluate(() => { (window as any).clicks = 0; document.querySelector('.stage')!.addEventListener('click', () => (window as any).clicks++); });
    const a = await at(p, 1700, 50);
    await drag(p, a, 2390 - a.x, 0);
    expect(await p.evaluate(() => (window as any).clicks)).toBe(0);
    await p.close();
  });

  it('selectAll selects every outermost object that shows, skipping #ghost and #black', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    const m = await C(p, 'selectAll');
    expect(ids(m)).toEqual({ type: 'selection', id: 'a', ids: ['a', 'b', 'h', 'p', 'blk', 'card', 'inner'] }); // #wrap shows nothing
    expect((await msgs(p)).map(ids)).toEqual([ids(m)]);
    await p.close();
  });

  it('skips what hitBlocked refuses in clicks, the marquee and selectAll', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { (window as any).SageCanvas.hitBlocked = (el: Element) => el.id === 'a'; });
    expect(await hit(p, 150, 150)).toBeNull();
    await marquee(p, 50, 50, 950, 650);
    expect((await msgs(p)).map(ids).at(-1)).toEqual({ type: 'select', id: 'b', ids: ['b'] });
    expect((await C(p, 'selectAll')).ids).not.toContain('a');
    await p.close();
  });

  it('a blocked container blocks its children in clicks, the marquee and selectAll', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => {
      document.querySelector('#card .ttl')!.id = 'ttl';
      (window as any).SageCanvas.hitBlocked = (el: Element) => el.id === 'card';
    });
    expect(await hit(p, 1520, 525)).toBeNull(); // the title falls through with its card
    await marquee(p, 1450, 420, 1900, 750); // neither the card nor its titled child
    expect(await msgs(p)).toEqual([]);
    const all = (await C(p, 'selectAll')).ids;
    expect(all).not.toContain('card');
    expect(all).not.toContain('ttl');
    await p.close();
  });

  it('draws no marquee and has no selectAll without opts.build', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'));
    await C(p, 'select', 'a');
    await msgs(p);
    await marquee(p, 50, 50, 950, 650);
    expect((await msgs(p)).map((x) => [x.type, x.id])).toEqual([['select', null]]);
    expect(await C(p, 'selectAll')).toBeNull();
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
    await C(q, `document.getElementById('a').dataset.name = '  Big   stat '`);
    expect(await C(q, `SageCanvas.info('a')`)).toMatchObject({ name: 'Big stat' });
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

describe('locked objects (data-locked)', () => {
  const C = (p: Page, fn: string, ...args: unknown[]) => p.evaluate(([fn, args]) => (window as any).SageCanvas[fn as string](...(args as unknown[])), [fn, args] as const);
  const ids = (m: Msg | undefined) => m && { type: m.type, id: m.id, ids: m.ids };
  const lock = (p: Page, id: string) => p.evaluate((id) => document.getElementById(id)!.setAttribute('data-locked', ''), id);

  it('a click falls through a locked object to the one beneath it', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => {
      const top = document.createElement('div');
      top.id = 'lid';
      top.style.cssText = 'position:absolute;left:100px;top:100px;width:200px;height:100px;background:#999';
      document.getElementById('s1')!.appendChild(top);
    });
    expect(await hit(p, 150, 150)).toBe('lid'); // unlocked, it takes the click
    await lock(p, 'lid');
    expect(await hit(p, 150, 150)).toBe('a');
    const c = await at(p, 150, 150);
    await p.mouse.click(c.x, c.y);
    expect((await msgs(p)).map(ids)).toEqual([{ type: 'select', id: 'a', ids: ['a'] }]);
    await p.close();
  });

  it('the host can still select a locked object, and info reports it locked and not movable', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await lock(p, 'a');
    const m = await C(p, 'select', 'a');
    expect(m).toMatchObject({ type: 'select', id: 'a', locked: true, movable: false });
    expect(await C(p, 'info', 'b')).toMatchObject({ id: 'b', locked: false, movable: true });
    await p.close();
  });

  it('a locked object does not drag or nudge, and shows no handles', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await lock(p, 'a');
    await C(p, 'select', 'a');
    await msgs(p);
    await drag(p, await at(p, 150, 150), 100, 50);
    await p.keyboard.press('ArrowRight');
    await p.waitForTimeout(120);
    expect((await msgs(p)).filter((m) => m.type === 'move' || m.type === 'resize')).toEqual([]);
    expect(await style(p, 'a')).toMatchObject({ left: '100px', top: '100px' });
    await p.close();
  });

  it('the marquee and selectAll skip a locked object and everything inside a locked group', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { document.querySelector('#card .ttl')!.id = 'ttl'; });
    await lock(p, 'a');
    await lock(p, 'card');
    await marquee(p, 50, 50, 950, 650);
    expect((await msgs(p)).map(ids).at(-1)).toEqual({ type: 'select', id: 'b', ids: ['b'] });
    const all = (await C(p, 'selectAll')).ids;
    for (const id of ['a', 'card', 'ttl']) expect(all).not.toContain(id);
    await p.close();
  });

  it('Tab and Escape pass over locked objects and everything inside a locked group', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { document.querySelector('#card .ttl')!.id = 'ttl'; });
    await lock(p, 'a');
    await lock(p, 'card');
    await C(p, 'select', 'b');
    await msgs(p);
    for (let i = 0; i < 12; i++) await p.keyboard.press('Tab');
    const seen = (await msgs(p)).filter((m) => m.type === 'select').map((m) => m.id);
    expect(seen.length).toBeGreaterThan(0);
    for (const id of ['a', 'card', 'ttl']) expect(seen).not.toContain(id);
    await C(p, 'select', 'ttl'); // the host selects the locked card's title
    await msgs(p);
    await p.keyboard.press('Escape'); // does not climb onto the locked card
    expect((await msgs(p)).map((m) => [m.type, m.id])).toEqual([['select', null]]);
    await p.close();
  });

  it('a locked text object selected by the host does not start an in-place edit', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await lock(p, 'p');
    await C(p, 'select', 'p');
    await msgs(p);
    await p.keyboard.press('Enter');
    await p.keyboard.press('x');
    await p.keyboard.press('Escape');
    const got = await msgs(p);
    expect(got.filter((m) => m.type === 'editing' || m.type === 'text' || m.type === 'refused')).toEqual([]);
    expect(await p.evaluate(() => document.getElementById('p')!.textContent)).toBe('plain words here');
    await p.close();
  });

  it('gates hitBlocked on data-locked, on the element or an ancestor', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await p.evaluate(() => { document.querySelector('#card .ttl')!.id = 'ttl'; });
    await lock(p, 'card');
    const gate = await p.evaluate(() => {
      const S = (window as any).SageCanvas, el = (id: string) => document.getElementById(id);
      return [S.hitBlocked(el('card')), S.locked(el('ttl')), S.hitBlocked(el('b')), S.locked(el('b'))];
    });
    expect(gate).toEqual([true, true, false, false]);
    expect(await C(p, 'info', 'ttl')).toMatchObject({ locked: true, movable: false });
    await p.evaluate(() => document.getElementById('card')!.removeAttribute('data-locked'));
    expect(await p.evaluate(() => (window as any).SageCanvas.hitBlocked(document.getElementById('card')))).toBe(false);
    expect(await hit(p, 1520, 525)).toBe('card'); // unlocked, it takes clicks again
    await p.close();
  });

  async function marquee(p: Page, x0: number, y0: number, x1: number, y1: number) {
    const a = await at(p, x0, y0), b = await at(p, x1, y1);
    await drag(p, a, b.x - a.x, b.y - a.y);
  }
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
    expect(row('bugchip').positioned).toBe(true);
    expect(row('hnlist').positioned).toBe(false);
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

describe('setHidden (hide in editor, session only)', () => {
  const C = (p: Page, js: string) => p.evaluate(js);
  it('hides the elements through #sc-hidden without touching their markup or posting anything', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    const before = await C(p, `document.getElementById('a').outerHTML + document.getElementById('card').outerHTML`);
    await allMsgs(p);
    expect(await C(p, `SageCanvas.setHidden(['a', 'card'])`)).toEqual(['a', 'card']);
    expect(await C(p, `document.getElementById('a').outerHTML + document.getElementById('card').outerHTML`)).toBe(before);
    expect(await C(p, `getComputedStyle(document.getElementById('a')).visibility`)).toBe('hidden');
    expect(await C(p, `getComputedStyle(document.querySelector('#card .ttl')).visibility`)).toBe('hidden');
    expect(await C(p, `!!document.querySelector('.stage #sc-hidden')`)).toBe(false);
    expect(await allMsgs(p)).toEqual([]);
    await p.close();
  });

  it('is not hittable by clicks or selectAll, and shows again when cleared', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, `SageCanvas.setHidden(['a', 'card'])`);
    expect(await hit(p, 150, 150)).toBeNull();
    expect(await hit(p, 1520, 525)).toBeNull();
    const all = ((await C(p, `SageCanvas.selectAll()`)) as Msg).ids as string[];
    expect(all).not.toContain('a');
    expect(all).not.toContain('card');
    await C(p, `SageCanvas.setHidden([])`);
    expect(await hit(p, 150, 150)).toBe('a');
    expect(await C(p, `getComputedStyle(document.getElementById('a')).visibility`)).toBe('visible');
    await p.close();
  });

  it('keeps a hidden selection through a revalidate and leaves activeRoot alone', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, `SageCanvas.select('a'); SageCanvas.setHidden(['a', 's1'])`);
    await C(p, `SageCanvas.revalidate()`);
    expect(await C(p, `SageCanvas.selection()`)).toBe('a');
    expect(await C(p, `SageCanvas.activeRoot()`)).toBe('s1');
    expect(await C(p, `getComputedStyle(document.getElementById('a')).visibility`)).toBe('hidden'); // sheet back on
    await p.close();
  });

  it('does not change the layers probe bits', async () => {
    const p = await open(path.join(tmp, 'build/index.html'));
    const bits = () => p.evaluate(() => (window as any).SageCanvas.layers([5, 13.5]).rows.map((r: any) => `${r.id}:${r.bits}`));
    const before = await bits();
    await C(p, `SageCanvas.setHidden(['src1', 'c1-eye'])`);
    expect(await bits()).toEqual(before);
    await p.close();
  });

  it('uses its own style even when a talk element has the id sc-hidden', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, `document.querySelector('.stage').insertAdjacentHTML('beforeend', '<p id="sc-hidden">Note</p>')`);
    const note = await C(p, `document.querySelector('p#sc-hidden').outerHTML`);
    await C(p, `SageCanvas.setHidden(['a'])`);
    expect(await C(p, `document.querySelector('p#sc-hidden').outerHTML`)).toBe(note);
    expect(await C(p, `getComputedStyle(document.getElementById('a')).visibility`)).toBe('hidden');
    await p.close();
  });

  it('beats a talk rule that shows a child with an id and a class', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, `document.body.insertAdjacentHTML('beforeend', '<style>#card .ttl { visibility: visible !important; }</style>')`);
    await C(p, `SageCanvas.setHidden(['card'])`);
    expect(await C(p, `getComputedStyle(document.querySelector('#card .ttl')).visibility`)).toBe('hidden');
    await p.close();
  });

  it('keeps hiding across a disable and enable, and refuses bad ids', async () => {
    const p = await open(path.join(tmp, 'synthetic.html'), { build: true });
    await C(p, `SageCanvas.setHidden(['a'])`);
    await C(p, `SageCanvas.disable(); SageCanvas.enable({ post: (m) => window.__msgs.push(m), build: true })`);
    expect(await hit(p, 150, 150)).toBeNull();
    await expect(C(p, `SageCanvas.setHidden('a')`)).rejects.toThrow(/setHidden/);
    await expect(C(p, `SageCanvas.setHidden(['a>div'])`)).rejects.toThrow(/setHidden/);
    await p.close();
  });
});
