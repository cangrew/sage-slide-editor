// Self-test: the edit round trip on a temp copy (SelfTestEditing.swift). No edit mode: the
// paused canvas is editable as soon as the talk opens. Select #c1-eye by a click and drag it
// 40 px; put the caret in the headline, retype it, leave with Esc; check Ctrl+Z inside the text
// is the text's own; bold a range from the format bar; drill into #c1-bench and retype its
// second line (which gives it an id); set a hold from the inspector's code path; check that
// playing hides the overlay; then undo all five edits and check every source file is
// byte-identical to the start. The canvas's own edits must not reload the canvas. Last, enter
// #need1's drawing, drag one part (a setSvgAttrs of its x and y), undo, and compare hashes.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InspectorFormat } from '@sage/app-core/inspector';
import type { Hold } from '@sage/app-core/talk-folder';
import type { App } from '../app.ts';
import { sleep, waitFor, type SelfTestContext } from './runner.ts';
import { KEY_JS, OVERLAY_ON_JS, OVERLAY_STATE_JS, POINTER_JS, RANGE_JS, REPLACE_JS, SVG_POINTER_JS } from './page-scripts.ts';
import { booted, canvasCall, goToHold, shot, sources, tempCopy } from './steps-canvas.ts';
import { captureRetrying } from '../platform/capture.ts';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const num = InspectorFormat.number;

class Editing {
  constructor(readonly app: App) {}
  get s() { return this.app.store.state; }
  get sel() { return this.s.editing.selection; }
  get film() { return this.app.canvas.filmHost!; }
  get edits() { return this.app.editing.edits; }
  call(body: string, args: Record<string, unknown> = {}) { return canvasCall(this.app, body, args); }
  async press(selector: string, dx = 0, dy = 0, nosnap = false) {
    await this.call(POINTER_JS, { q: selector, dx, dy, nosnap });
    await sleep(150);
  }
  async key(name: string) { await this.call(KEY_JS, { name }); }
  async overlayOn() { return (await this.call(OVERLAY_ON_JS)) === true; }
  async overlayState() { return String(await this.call(OVERLAY_STATE_JS)); }
  text(id: string) { return this.call('return document.getElementById(id).textContent', { id }); }

  /** Waits for `applied` edits in all; with `reload` the canvas must reload, without it must not. */
  async waitForEdit(applied: number, ready: number, reload = true): Promise<boolean> {
    const ok = await waitFor(30, () => this.edits.state.applied >= applied && (!reload || this.film.readyCount > ready) && !this.edits.state.busy);
    await waitFor(5, () => this.overlayOn());
    await sleep(reload ? 300 : 800); // a stray reload would show by now
    return ok && this.edits.lastError === undefined && (reload || this.film.readyCount === ready);
  }

  async firstHoldShowing(id: string): Promise<Hold | undefined> {
    for (const h of this.s.document.holds) {
      if ((await this.call('T.seek(t); return SageCanvas.visible(document.getElementById(id));', { t: h.at, id })) === true) return h;
    }
    return undefined;
  }
}

export async function editRoundTripStep(app: App, ctx: SelfTestContext, source: string): Promise<void> {
  const { copy, remove } = tempCopy(source, 'edit');
  const start = sources(copy);
  const log = [`files ${start.size}`];
  try {
    await run(new Editing(app), ctx, copy, start, log);
  } finally {
    ctx.write('edit.txt', log.join('\n') + '\n');
    remove();
  }
}

async function run(e: Editing, ctx: SelfTestContext, copy: string, start: Map<string, Buffer>, log: string[]): Promise<void> {
  const { app } = e;
  await app.openPath(copy);
  const opened = await waitFor(60, () => booted(app) && e.s.document.holds.length >= 2 && e.s.document.talk?.root.endsWith('/talk') === true && !!app.editing.currentSpine);
  if (!ctx.check(opened, 'edit: temp copy opened')) return;

  const h2 = e.s.document.holds[1]!;
  await goToHold(app, h2.index);
  const on = await waitFor(10, () => e.overlayOn());
  if (!ctx.check(on, 'edit: the paused canvas is editable with no mode to turn on (overlay present)')) return;

  // 1. Select #c1-eye by clicking it, then drag it 40 px right (Ctrl held: no snapping).
  const ready0 = e.film.readyCount;
  await e.press('#c1-eye');
  const selected = await waitFor(5, () => e.sel?.id === 'c1-eye');
  ctx.check(selected, `edit: a click on #c1-eye selected it (selection ${e.sel?.id ?? 'none'}, left ${e.sel ? num(e.sel.left) : '-'})`);
  const left0 = e.sel?.left ?? NaN;
  await e.press('#c1-eye', 40, 0, true);
  const moved = await e.waitForEdit(1, ready0, false);
  const scene = join(copy, 'scenes/line.html');
  const m = /id="c1-eye" data-a style="position:absolute;left:(-?\d+)px;top:110px"/.exec(readFileSync(scene, 'utf8'));
  const written = m ? Number(m[1]) : undefined;
  ctx.check(moved && written !== undefined && Math.abs(written - (left0 + 40)) <= 1,
    `edit: dragging #c1-eye 40 px wrote left:${written ?? '?'}px into scenes/line.html (want ${num(left0 + 40)} ± 1)`);
  ctx.check(near(e.film.t, h2.at) && e.sel?.id === 'c1-eye' && written !== undefined && e.sel.left === written,
    `edit: after the move the canvas stayed at t=${h2.at} (t=${e.film.t}) without a reload (loads ${e.film.readyCount - ready0}) with #c1-eye still selected at left ${e.sel ? num(e.sel.left) : '-'}`);
  log.push(`move: left ${left0} -> ${e.sel?.left ?? NaN}, undo ${e.edits.undoTitle}`);
  await shot(app, ctx, 'edit-moved.png');

  // 2. At hold 1, click the headline #t-g, click it again (the caret goes in), retype, Esc.
  const h1 = e.s.document.holds[0]!;
  await goToHold(app, h1.index);
  const ready1 = e.film.readyCount;
  await e.press('#t-g');
  await waitFor(5, () => e.sel?.id === 't-g');
  await e.press('#t-g');
  const caret = await waitFor(5, () => e.s.editing.textEditing === 't-g');
  const editable = await e.call("return document.getElementById('t-g').getAttribute('contenteditable')");
  ctx.check(caret && editable === 'true' && e.sel?.id === 't-g',
    `edit: clicking the selected #t-g put the caret in its text with no mode (textEditing ${e.s.editing.textEditing ?? 'none'}, contenteditable ${String(editable)})`);
  const newText = 'How Far along are We?';
  await e.call(REPLACE_JS, { q: '#t-g', text: newText });
  await e.key('Escape');
  const left = await waitFor(5, () => e.s.editing.textEditing === null);
  const texted = await e.waitForEdit(2, ready1, false);
  ctx.check(left && texted && readFileSync(scene, 'utf8').includes(`>${newText}</h1>`), `edit: Esc left text editing and saved '${newText}' into the scene`);
  const shows = await e.text('t-g');
  ctx.check(shows === newText && near(e.film.t, h1.at) && e.sel?.id === 't-g' && e.s.editing.textEditing === null,
    `edit: the canvas shows the new headline at t=${h1.at} with #t-g still selected, caret gone (shows '${String(shows)}')`);
  log.push(`text: '${String(shows)}'`);
  await shot(app, ctx, 'edit-text.png');

  // 3. Ctrl+Z with the caret in the text undoes the typing, not the app's last edit.
  await e.press('#t-g');
  await waitFor(5, () => e.s.editing.textEditing === 't-g');
  await e.call("document.execCommand('insertText', false, '!!'); return true;");
  const typed = String(await e.text('t-g'));
  await app.dispatch({ type: 'edit.undo' });
  await sleep(300);
  const afterUndo = await e.text('t-g');
  ctx.check(typed.length === newText.length + 2 && typed.includes('!!') && afterUndo === newText && e.edits.undoStack.length === 2 && e.s.editing.textEditing === 't-g',
    `edit: Ctrl+Z in canvas text undid the typing ('${typed}' -> '${String(afterUndo)}'), the app's undo stack kept ${e.edits.undoStack.length} edits`);
  await e.key('Escape');
  await waitFor(5, () => e.s.editing.textEditing === null);
  await sleep(400);
  ctx.check(e.edits.state.applied === 2, `edit: leaving unchanged text saved nothing (applied ${e.edits.state.applied})`);
  await e.key('Escape');
  ctx.check(await waitFor(5, () => e.sel === null), 'edit: Esc again deselected');

  // 4. Bold "Junayed Mahmud" in the authors line from the format bar.
  const ready2 = e.film.readyCount;
  await e.press('#t-au');
  await waitFor(5, () => e.sel?.id === 't-au');
  await e.press('#t-au');
  await waitFor(5, () => e.s.editing.textEditing === 't-au');
  await e.call(RANGE_JS, { id: 't-au', start: 0, end: 14 });
  await waitFor(5, () => e.s.editing.textState?.range === true);
  ctx.check(await waitFor(5, () => !!e.sel?.rect && e.sel.id === 't-au' && app.editing.formatTarget),
    `edit: the format bar shows over the selected text (anchor ${e.sel?.rect ? JSON.stringify(e.sel.rect) : 'none'})`);
  await app.dispatch({ type: 'canvas.format', format: { kind: 'bold' } });
  ctx.check(await waitFor(5, () => e.s.editing.textState?.bold === true),
    `edit: the format bar's B bolded the selected range in place (state ${JSON.stringify(e.s.editing.textState)})`);
  await shot(app, ctx, 'edit-bold.png');
  const win = await captureRetrying(async () => app.window?.webContents.capturePage());
  if (win && !win.isEmpty()) ctx.write('edit-window.png', win.toPNG());
  await e.key('Escape');
  const bolded = await e.waitForEdit(3, ready2, false);
  const scene3 = readFileSync(scene, 'utf8');
  ctx.check(bolded && scene3.includes('"><b>Junayed Mahmud</b> · <b>Sparsh Pandey</b>'), 'edit: Bold from the format bar wrote <b>Junayed Mahmud</b> into the scene');
  log.push(`bold: ${scene3.includes('<b>Junayed Mahmud</b>')}`);

  // 4b. Drill into #c1-bench: a click selects the block, a second its second line (no id: the
  // address c1-bench>p.sub:1), a third puts the caret in. Retyping gives the line an id.
  const bench = await e.firstHoldShowing('c1-bench');
  if (bench) {
    await goToHold(app, bench.index);
    await waitFor(5, () => e.overlayOn());
    const ready4 = e.film.readyCount;
    const line = '#c1-bench > p.sub:nth-of-type(2)', addr = 'c1-bench>p.sub:1';
    await e.press(line);
    const outer = await waitFor(5, () => e.sel?.id === 'c1-bench');
    await e.press(line);
    const inner = await waitFor(5, () => e.sel?.id === addr);
    ctx.check(outer && inner, `edit: a click on #c1-bench's second line selected #c1-bench, a second click the line itself (selection ${e.sel?.id ?? 'none'})`);
    await e.press(line);
    const inLine = await waitFor(5, () => e.s.editing.textEditing === addr);
    const lineText = 'Unit tests have set the bar.';
    await e.call(REPLACE_JS, { q: line, text: lineText });
    await e.key('Escape');
    const saved = await e.waitForEdit(4, ready4, false);
    const domId = await e.call("return document.querySelector('#c1-bench > p.sub:nth-of-type(2)').id");
    ctx.check(inLine && saved && readFileSync(scene, 'utf8').includes(`<p id="c1-bench-sub" class="sub" style="margin-top:10px;font-size:34px">${lineText}</p>`)
      && e.sel?.id === 'c1-bench-sub' && domId === 'c1-bench-sub' && e.film.readyCount === ready4,
      `edit: retyping the line gave it the id #c1-bench-sub in the scene and on the canvas, without a reload (selection ${e.sel?.id ?? 'none'}, page id '${String(domId)}', loads ${e.film.readyCount - ready4})`);
    log.push(`drill-down: ${e.sel?.id ?? 'none'}`);
    await shot(app, ctx, 'edit-drill.png');
    await goToHold(app, h1.index);
  } else {
    ctx.check(false, 'edit: a hold where #c1-bench shows');
  }
  const editsBeforeHold = e.edits.state.applied;

  // 5. Set the title beat's hold from the inspector's code path.
  const hold = e.s.document.holds.find((h) => h.index === e.s.playback.selectedHold) ?? h1;
  const located = hold.beat ? app.editing.currentSpine?.locate(hold.beat) : undefined;
  const rel = located?.beat.hold ?? InspectorFormat.relativeHolds(e.s.document.holds)[hold.index];
  if (!hold.beat || !located || rel === undefined) { ctx.check(false, 'edit: current beat for the hold'); return; }
  const ready3 = e.film.readyCount;
  const newHold = InspectorFormat.nudged(rel, 0.5);
  void app.editing.apply({ op: 'setHold', args: { ref: hold.beat, hold: newHold } });
  const held = await e.waitForEdit(editsBeforeHold + 1, ready3);
  ctx.check(held && near(e.s.document.holds[0]?.at ?? 0, newHold) && app.editing.currentSpine?.locate(hold.beat)?.beat.hold === newHold,
    `edit: setHold ${hold.beat} ${rel} -> ${newHold} moved hold 1 to ${e.s.document.holds[0]?.at ?? 0}`);
  const titles = e.edits.undoStack.map((u) => u.title);
  ctx.check(JSON.stringify(titles) === JSON.stringify(['Move', 'Edit Text', 'Edit Text', 'Edit Text', 'Set Hold']), `edit: undo stack ${JSON.stringify(titles)}`);
  log.push(`hold: ${rel} -> ${newHold}; stack ${JSON.stringify(titles)}`);
  await shot(app, ctx, 'edit-hold.png');

  // 6. Play hides the overlay; pausing brings it back.
  if (e.sel?.id !== 't-au') await e.press('#t-au');
  await waitFor(5, () => e.sel?.id === 't-au');
  app.canvas.through();
  const hidden = await waitFor(3, async () => (await e.overlayState()) === 'suspended');
  ctx.check(hidden, `edit: Play hid the overlay (overlay ${await e.overlayState()}, playing ${e.s.playback.playing})`);
  app.canvas.pause();
  const back = await waitFor(3, async () => (await e.overlayState()) === 'shown');
  await sleep(300);
  const stillShows = (await e.call("return SageCanvas.visible(document.getElementById('t-au'))")) === true;
  ctx.check(back && (e.sel?.id ?? null) === (stillShows ? 't-au' : null),
    `edit: pausing brought the overlay back at t=${num(e.s.playback.t)} (selection ${e.sel?.id ?? 'none'}, #t-au ${stillShows ? 'shows' : 'hidden'})`);
  await goToHold(app, h1.index);

  // 7. Undo all five.
  const total = e.edits.undoStack.length;
  for (let i = 0; i < total; i++) {
    const ready = e.film.readyCount;
    const r = await e.edits.undo();
    const reloaded = await waitFor(30, () => e.film.readyCount > ready && !e.edits.state.busy);
    log.push(`undo ${i + 1}: ${r ? 'ok' : e.edits.lastError ?? 'failed'}, reloaded ${reloaded}`);
    if (!r) break;
  }
  await sleep(500);
  const end = sources(copy);
  const differing = differingFiles(start, end);
  const identical = ctx.check(differing.length === 0, `edit: after ${total} undos every source file is byte-identical to the start (${differing.length ? `differ: ${differing.join(', ')}` : `${end.size} files`})`);
  ctx.check(!e.edits.canUndo && e.edits.redoStack.length === 5, `edit: undo stack empty, redo stack ${JSON.stringify(e.edits.redoStack.map((u) => u.title))}`);

  await waitFor(5, () => e.overlayOn());
  const title = await e.text('t-g');
  const eyeLeft = await e.call("return getComputedStyle(document.getElementById('c1-eye')).left");
  const authors = await e.call("return document.getElementById('t-au').innerHTML.startsWith('Junayed Mahmud ·')");
  ctx.check(title === 'How Far are We?' && eyeLeft === `${num(left0)}px` && authors === true && near(e.s.document.holds[0]?.at ?? 0, h1.at),
    `edit: the canvas shows the original (headline '${String(title)}', #c1-eye left ${String(eyeLeft)}, authors unbolded ${String(authors)}, hold 1 at ${e.s.document.holds[0]?.at ?? 0})`);
  await shot(app, ctx, 'edit-undone.png');
  if (identical) await drawingPart(e, ctx, copy, start, log);
  else log.push('drawing: skipped, the sources already differ from the start');
}

// need1's icon: its front card is the third rect (no id, so an address). (18, 10) in the icon's
// user units is on that card only. The svg draws at 1.25 stage px a unit, so a drag of (25, 15)
// stage px moves the card by (20, 12).
const CARD = 'need1>svg>rect:2';
const CARD_SRC = '<rect x="14" y="6" width="78" height="64" rx="8" fill="#fff" stroke="#1d1d1f" stroke-width="3"/>';
const CARD_MOVED = /<rect id="need1-rect" x="(-?[\d.]+)" y="(-?[\d.]+)" width="78" height="64" rx="8" fill="#fff" stroke="#1d1d1f" stroke-width="3"\/>/;

/** The paths whose bytes differ between the two snapshots, or that only one has, sorted. */
function differingFiles(a: Map<string, Buffer>, b: Map<string, Buffer>): string[] {
  return [...new Set([...a.keys(), ...b.keys()])].filter((k) => !a.has(k) || !b.has(k) || !a.get(k)!.equals(b.get(k)!)).sort();
}

/** One sha256 over the files' paths and bytes, in path order. */
function digest(files: Map<string, Buffer>): string {
  const h = createHash('sha256');
  for (const k of [...files.keys()].sort()) h.update(k).update('\0').update(files.get(k)!).update('\0');
  return h.digest('hex');
}

/** Double-click into #need1's icon, drag its front card, check the setSvgAttrs, undo it. */
async function drawingPart(e: Editing, ctx: SelfTestContext, copy: string, start: Map<string, Buffer>, log: string[]): Promise<void> {
  const hold = await e.firstHoldShowing('need1');
  if (!ctx.check(hold !== undefined && await goToHold(e.app, hold.index), 'drawing: a hold where #need1 shows') || !hold) return;
  await waitFor(5, () => e.overlayOn());
  const at = { q: '#need1 svg', ux: 18, uy: 10, dx: 0, dy: 0, dbl: false };
  await e.call(SVG_POINTER_JS, { ...at, dbl: true });
  const entered = await waitFor(5, () => e.sel?.id === CARD && e.s.editing.scope !== null);
  if (!ctx.check(entered, `drawing: a double-click on #need1's icon entered it (scope ${e.s.editing.scope ?? 'none'}) at its front card (selection ${e.sel?.id ?? 'none'})`)) return;

  const [ready, applied0] = [e.film.readyCount, e.edits.state.applied];
  await e.call(SVG_POINTER_JS, { ...at, dx: 25, dy: 15 });
  const moved = await e.waitForEdit(applied0 + 1, ready, false);
  const scene = readFileSync(join(copy, 'scenes/dfb.html'), 'utf8');
  const m = CARD_MOVED.exec(scene);
  const [x, y] = m ? [Number(m[1]), Number(m[2])] : [NaN, NaN];
  const onlyXY = !!m && scene.replace(m[0], CARD_SRC) === start.get('scenes/dfb.html')?.toString('utf8');
  ctx.check(moved && onlyXY && Math.abs(x - 34) <= 0.5 && Math.abs(y - 18) <= 0.5 && e.edits.undoTitle === 'Undo Move' && e.sel?.id === 'need1-rect',
    `drawing: dragging the card wrote setSvgAttrs x ${x} y ${y} (want 34, 18) (and the assigned id #need1-rect) and nothing else into scenes/dfb.html (${onlyXY ? 'only x, y and id' : 'more changed'}, ${e.edits.undoTitle}, selection ${e.sel?.id ?? 'none'})`);
  log.push(`drawing: ${CARD} -> x ${x} y ${y}, ${e.edits.undoTitle}`);
  await shot(e.app, ctx, 'edit-drawing.png');

  const ready2 = e.film.readyCount;
  const undone = await e.edits.undo();
  await waitFor(30, () => e.film.readyCount > ready2 && !e.edits.state.busy);
  await sleep(500);
  const end = sources(copy);
  const differing = differingFiles(start, end);
  const [before, after] = [digest(start), digest(end)];
  const shown = await e.call("return document.querySelector('#need1 svg rect:nth-of-type(3)').getAttribute('x')");
  const redo = e.edits.redoStack.map((u) => u.title).join();
  const clean = e.edits.lastError === undefined && !e.edits.canUndo && redo === 'Move';
  ctx.check(!!undone && clean && differing.length === 0 && shown === '14',
    `drawing: one undo put the card back (canvas x ${String(shown)}, redo [${redo}], error ${e.edits.lastError ?? 'none'}) and the sources hash the same (${before.slice(0, 12)} vs ${after.slice(0, 12)}${differing.length ? `, differ: ${differing.join(', ')}` : ''})`);
  log.push(`drawing undo: ${before === after ? 'same hash' : 'hash differs'}`);
  await e.key('Escape');
  await e.key('Escape');
}
