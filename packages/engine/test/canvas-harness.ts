// The canvas test harness: the browser the overlay runs in, the stage fixtures, and the page
// helpers shared by the canvas suites. A suite calls useCanvasHarness() once at its top level.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll } from 'vitest';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
export const SRC = path.join(REPO, 'packages/engine/src');
const CANVAS_JS = path.join(SRC, 'canvas.js');
const run = promisify(execFile);
/**
 * The engine the overlay is tested in: WebKit (the Mac app's WKWebView) by default on macOS,
 * Chromium (the Linux app's Electron) elsewhere. SAGE_CANVAS_BROWSER picks one explicitly.
 */
const ENGINE = process.env.SAGE_CANVAS_BROWSER ?? (process.platform === 'darwin' ? 'webkit' : 'chromium');

export type Msg = Record<string, unknown> & { type: string };
let browser: Browser;
export let tmp = '';

export const SYNTHETIC = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${path.join(SRC, 'talk.css')}">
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

// Drawings (C1b): #dia scales a 100x50 viewBox by 4 and holds a g wrapper with two shapes, a
// text and a Bezier path; #s1-x-wires is the scene's wire layer at index 0, below the objects
// (a connector between #dia and #rot); #bare is an svg that is itself the object; #rot is a box rotated by CSS.
const DIAGRAM = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${path.join(SRC, 'talk.css')}">
<style>body{font-size:16px}</style></head><body>
<div class="film"><div class="stage">
  <div class="scene" id="s1">
    <svg id="s1-x-wires" class="x-wires" viewBox="0 0 1920 1080" style="position:absolute;inset:0;width:1920px;height:1080px;pointer-events:none">
      <path id="w1" d="M 300 300 L 800 700" data-from="dia" data-to="rot" fill="none" stroke="#000" stroke-width="3"/></svg>
    <div id="dia" style="position:absolute;left:100px;top:100px;width:400px;height:200px"><svg viewBox="0 0 100 50" style="width:100%;height:100%">
      <g><rect x="0" y="0" width="40" height="20" fill="#c33"/><circle cx="70" cy="10" r="10" fill="#33c"/></g>
      <text x="5" y="40" font-size="8">label</text>
      <path d="M 50 45 C 60 30 80 30 95 45" fill="none" stroke="#000" stroke-width="2"/></svg></div>
    <svg id="bare" viewBox="0 0 10 10" style="position:absolute;left:1200px;top:150px;width:100px;height:100px"><rect width="10" height="10" fill="#3c3"/></svg>
    <div id="rot" style="position:absolute;left:700px;top:700px;width:200px;height:200px;background:#cc3;transform:rotate(30deg)"></div>
  </div>
</div></div>
<script>
  const stage = document.querySelector('.stage');
  const fit = () => { const s = Math.min(innerWidth / 1920, innerHeight / 1080); stage.style.transform = 'translate(-50%,-50%) scale(' + s + ')'; };
  fit(); addEventListener('resize', fit);
</script></body></html>`;

/**
 * Registers the browser launch and the fixture build (synthetic, flow, diagram and, unless build
 * is false, the compiled ISSTA talk) for the calling test file. Fixtures go under os.tmpdir(),
 * so TMPDIR moves them off a RAM-backed /tmp.
 */
export function useCanvasHarness({ build = true } = {}): void {
  beforeAll(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-canvas-'));
    fs.writeFileSync(path.join(tmp, 'synthetic.html'), SYNTHETIC);
    fs.writeFileSync(path.join(tmp, 'flow.html'), FLOW);
    fs.writeFileSync(path.join(tmp, 'diagram.html'), DIAGRAM);
    if (build) await run(process.execPath, [path.join(REPO, 'packages/core/src/cli.ts'), 'build', path.join(REPO, 'fixtures/issta26'), '--out', path.join(tmp, 'build')]);
    browser = await (ENGINE === 'chromium' ? chromium : webkit).launch();
  });
  afterAll(async () => {
    await browser?.close();
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });
}

/**
 * Opens a page with canvas.js enabled (diagram, build, menu, drop, reportNodes: the opts of those
 * names; enable
 * false: loaded only); messages are collected in window.__msgs.
 */
export async function open(file: string, { width = 1920, height = 1080, diagram = false, build = false, menu = false, drop = false, reportNodes = false, enable = true } = {}): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto('file://' + file);
  await page.waitForFunction(() => !!document.querySelector('.stage'));
  if (file.includes('/build/')) await page.waitForFunction(() => !!(window as any).T?.cps?.length);
  await page.addScriptTag({ path: CANVAS_JS });
  if (!enable) return page;
  await page.evaluate(({ diagram, build, menu, drop, reportNodes }) => {
    (window as any).__msgs = [];
    const flags = { ...(diagram ? { diagram } : {}), ...(build ? { build } : {}), ...(menu ? { menu } : {}), ...(drop ? { drop } : {}),
      ...(reportNodes ? { reportNodes } : {}) };
    (window as any).SageCanvas.enable({ post: (m: unknown) => (window as any).__msgs.push(m), nudgeDelay: 50, ...flags });
  }, { diagram, build, menu, drop, reportNodes });
  return page;
}
/** The edit messages since the last call (rect/editing/format updates for the host's format bar left out). */
export const msgs = async (p: Page): Promise<Msg[]> => (await allMsgs(p)).filter((m) => !['rect', 'editing', 'format'].includes(m.type));
export const allMsgs = (p: Page): Promise<Msg[]> => p.evaluate(() => (window as any).__msgs.splice(0));
/** A select message's fields other than rect and text, which depend on layout and fonts. */
export const sel = (m: Msg | undefined) => { if (!m) return m; const { rect, text, ...rest } = m; return rest; };
export const hit = (p: Page, x: number, y: number) => p.evaluate(([x, y]) => (window as any).SageCanvas.hitTest(x, y), [x, y] as const);
/** Client point of a stage point. */
export const at = (p: Page, x: number, y: number) => p.evaluate(([x, y]) => {
  const r = document.querySelector('.stage')!.getBoundingClientRect(), k = r.width / 1920;
  return { x: r.left + x * k, y: r.top + y * k };
}, [x, y] as const);
export async function drag(p: Page, from: { x: number; y: number }, dx: number, dy: number, meta = false) {
  if (meta) await p.keyboard.down('Meta');
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  await p.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 3 });
  await p.mouse.move(from.x + dx, from.y + dy, { steps: 3 });
  await p.mouse.up();
  if (meta) await p.keyboard.up('Meta');
}
/** A box handle (nw, n, ...) or an end handle (from, to) of the selection. */
export const handle = (p: Page, h: string) => p.evaluate((h) => {
  const r = document.querySelector(`.sage-canvas-overlay .sc-h[data-h="${h}"], .sage-canvas-overlay .sc-end[data-end="${h}"]`)!.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}, h);
export const style = (p: Page, id: string) => p.evaluate((id) => {
  const s = document.getElementById(id)!.style;
  return { left: s.left, top: s.top, width: s.width, height: s.height };
}, id);
