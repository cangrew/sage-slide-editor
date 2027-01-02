// Self-test: the edit round trip on a temp copy (SelfTestEditing.swift). No edit mode: the
// paused canvas is editable as soon as the talk opens. Select #c1-eye by a click and drag it
// 40 px; put the caret in the headline, retype it, leave with Esc; check Ctrl+Z inside the text
// is the text's own; bold a range from the format bar; drill into #c1-bench and retype its
// second line (which gives it an id); set a hold from the inspector's code path; check that
// playing hides the overlay; then undo all five edits and check every source file is
// byte-identical to the start. The canvas's own edits must not reload the canvas.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InspectorFormat } from '@sage/app-core/inspector';
import type { Hold } from '@sage/app-core/talk-folder';
import type { App } from '../app.ts';
import { sleep, waitFor, type SelfTestContext } from './runner.ts';
import { DRAG_TO_JS, KEY_JS, OVERLAY_ON_JS, OVERLAY_STATE_JS, POINTER_JS, RANGE_JS, REPLACE_JS } from './page-scripts.ts';
import { booted, canvasCall, goToHold, shot, sources, tempCopy } from './steps-canvas.ts';
import { captureRetrying } from '../platform/capture.ts';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const num = InspectorFormat.number;

/** The source files that differ between two snapshots (changed, added or removed), sorted. */
const differingFiles = (start: Map<string, Buffer>, end: Map<string, Buffer>): string[] =>
  [...new Set([...start.keys(), ...end.keys()])].filter((k) => !start.get(k)?.equals(end.get(k) ?? Buffer.alloc(0)) || !end.has(k)).sort();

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
  ctx.check(differing.length === 0, `edit: after ${total} undos every source file is byte-identical to the start (${differing.length ? `differ: ${differing.join(', ')}` : `${end.size} files`})`);
  ctx.check(!e.edits.canUndo && e.edits.redoStack.length === 5, `edit: undo stack empty, redo stack ${JSON.stringify(e.edits.redoStack.map((u) => u.title))}`);

  await waitFor(5, () => e.overlayOn());
  const title = await e.text('t-g');
  const eyeLeft = await e.call("return getComputedStyle(document.getElementById('c1-eye')).left");
  const authors = await e.call("return document.getElementById('t-au').innerHTML.startsWith('Junayed Mahmud ·')");
  ctx.check(title === 'How Far are We?' && eyeLeft === `${num(left0)}px` && authors === true && near(e.s.document.holds[0]?.at ?? 0, h1.at),
    `edit: the canvas shows the original (headline '${String(title)}', #c1-eye left ${String(eyeLeft)}, authors unbolded ${String(authors)}, hold 1 at ${e.s.document.holds[0]?.at ?? 0})`);
  await shot(app, ctx, 'edit-undone.png');
}

/**
 * Self-test: the connector tool on a temp copy. Click its toolbar button to arm it and draw from
 * #c4-eye to #bugchip (one edit: #c4-x-wires, a path with an id and a head, its lifetime); drag
 * #bugchip (the path reroutes in the same undo step); undo once (both back), undo again, and
 * check every source file is byte-identical to the start.
 */
export async function connectorStep(app: App, ctx: SelfTestContext, source: string): Promise<void> {
  const { copy, remove } = tempCopy(source, 'connect');
  try {
    await drawConnector(new Editing(app), ctx, copy, sources(copy));
  } finally {
    remove();
  }
}

/** The connector path from #c4-eye to #bugchip in the scene: its id and d, or undefined. */
function wireIn(html: string): { id: string; d: string } | undefined {
  const tag = html.match(/<path [^>]*>/g)?.find((t) => t.includes('data-from="c4-eye"') && t.includes('data-to="bugchip"'));
  const id = tag && / id="([^"]+)"/.exec(tag)?.[1], d = tag && / d="([^"]+)"/.exec(tag)?.[1];
  return id && d ? { id, d } : undefined;
}

/** Clicks the build toolbar's Connector button in the talk window; false when it is missing or disabled. */
const CLICK_CONNECTOR_JS = `(() => { const b = document.querySelector('[data-testid="build.tool.connect"]'); if (!b || b.disabled) return false; b.click(); return true; })()`;

const chipLeft = (html: string) => Number(/id="bugchip" data-a style="left:(-?\d+)px/.exec(html)?.[1] ?? NaN);

async function drawConnector(e: Editing, ctx: SelfTestContext, copy: string, start: Map<string, Buffer>): Promise<void> {
  const { app } = e;
  await app.openPath(copy);
  const opened = await waitFor(60, () => booted(app) && e.s.document.talk?.root === copy && !!app.editing.currentSpine);
  const hold = opened ? await e.firstHoldShowing('bugchip') : undefined;
  if (!ctx.check(!!hold, 'connector: temp copy opened at a hold where #bugchip shows') || !hold) return;
  await goToHold(app, hold.index);
  await waitFor(10, () => e.overlayOn());
  const scene = join(copy, 'scenes/dfb.html'), read = () => readFileSync(scene, 'utf8');

  // 1. Arm the connector by clicking its toolbar button, then draw from #c4-eye to #bugchip.
  const clicked = await app.window?.webContents.executeJavaScript(CLICK_CONNECTOR_JS, true);
  ctx.check(clicked === true, 'connector: the toolbar has an enabled Connector button and it was clicked');
  const armed = await waitFor(5, async () => e.s.editing.tool === 'connect' && (await e.call('return SageCanvas.tool()')) === 'connect');
  ctx.check(armed, `connector: the Connector tool armed the canvas (tool ${e.s.editing.tool ?? 'none'})`);
  const [applied0, ready0] = [e.edits.state.applied, e.film.readyCount];
  await e.call(DRAG_TO_JS, { from: '#c4-eye', to: '#bugchip' });
  const drawn = await e.waitForEdit(applied0 + 1, ready0);
  const wire = wireIn(read());
  const lifetime = !!wire && [...sources(copy)].some(([k, v]) => k !== 'scenes/dfb.html' && !start.get(k)?.equals(v) && v.includes(`#${wire.id}`));
  ctx.check(drawn && !!wire && read().includes('id="c4-x-wires"') && read().includes(`data-head-of="${wire.id}"`) && lifetime && e.edits.undoTitle === 'Undo Insert Connector',
    `connector: drawing #c4-eye to #bugchip wrote #c4-x-wires and path #${wire?.id ?? '?'} with a head and its lifetime as one edit (${e.edits.undoTitle ?? 'no undo'})`);
  await shot(app, ctx, 'connector-drawn.png');
  if (!wire) return;

  // 2. Drag #bugchip 60 px right (Ctrl held: no snapping): the connector reroutes in the same edit.
  await e.press('#bugchip');
  await waitFor(5, () => e.sel?.id === 'bugchip');
  const [applied1, left0] = [e.edits.state.applied, chipLeft(read())];
  await e.press('#bugchip', 60, 0, true);
  const moved = await waitFor(30, () => e.edits.state.applied > applied1 && !e.edits.state.busy) && e.edits.lastError === undefined;
  const rerouted = wireIn(read());
  ctx.check(moved && Math.abs(chipLeft(read()) - (left0 + 60)) <= 1 && !!rerouted && rerouted.d !== wire.d && e.edits.undoStack.length === 2,
    `connector: dragging #bugchip moved it to left ${chipLeft(read())} (want ${left0 + 60} ± 1) and rerouted #${wire.id} to '${rerouted?.d ?? '?'}' in one edit (stack ${e.edits.undoStack.length})`);
  await shot(app, ctx, 'connector-rerouted.png');

  // 3. One undo restores both; a second takes the connector away.
  await e.edits.undo();
  await waitFor(30, () => !e.edits.state.busy);
  ctx.check(chipLeft(read()) === left0 && wireIn(read())?.d === wire.d,
    `connector: one undo put #bugchip back at left ${chipLeft(read())} and #${wire.id} back to its drawn d`);
  await e.edits.undo();
  await waitFor(30, () => !e.edits.state.busy);
  const differing = differingFiles(start, sources(copy));
  ctx.check(differing.length === 0, `connector: after both undos every source file is byte-identical to the start (${differing.length ? `differ: ${differing.join(', ')}` : 'all same'})`);
}
