// Self-test: the edit round trip on a temp copy (SelfTestEditing.swift). No edit mode: the
// paused canvas is editable as soon as the talk opens. Select #c1-eye by a click and drag it
// 40 px; put the caret in the headline, retype it, leave with Esc; check Ctrl+Z inside the text
// is the text's own; bold a range from the format bar; drill into #c1-bench and retype its
// second line (which gives it an id); set a hold from the inspector's code path; check that
// playing hides the overlay; then undo all five edits and check every source file is
// byte-identical to the start. The canvas's own edits must not reload the canvas. Edit Points
// (editPointsStep): drag, add and remove a vertex of need1's check path, then undo each exactly.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InspectorFormat } from '@sage/app-core/inspector';
import type { Hold } from '@sage/app-core/talk-folder';
import type { App } from '../app.ts';
import { sleep, waitFor, type SelfTestContext } from './runner.ts';
import { CENTER_JS, KEY_JS, OVERLAY_ON_JS, OVERLAY_STATE_JS, POINTER_JS, RANGE_JS, REPLACE_JS } from './page-scripts.ts';
import { booted, canvasCall, goToHold, shot, sources, tempCopy } from './steps-canvas.ts';
import { buildFeature } from '../build/install.ts';
import { captureRetrying } from '../platform/capture.ts';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
/** The source files that differ between two sources() snapshots. */
const differingFiles = (a: Map<string, Buffer>, b: Map<string, Buffer>) =>
  [...new Set([...a.keys(), ...b.keys()])].filter((k) => !a.get(k)?.equals(b.get(k) ?? Buffer.alloc(0)) || !b.has(k)).sort();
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

const CHECK_PATH = 'need1>svg>path';
const NODE = (n: number) => `.sage-canvas-overlay .sc-node[data-n="${n}"]`;
/** A double-click halfway between the node handles `a` and `b`, where a segment runs. */
const DBL_BETWEEN_JS = `
const ra = document.querySelector(a).getBoundingClientRect(), rb = document.querySelector(b).getBoundingClientRect();
const x = (ra.left + ra.right + rb.left + rb.right) / 4, y = (ra.top + ra.bottom + rb.top + rb.bottom) / 4;
(document.elementFromPoint(x, y) || document.body).dispatchEvent(new MouseEvent('dblclick', { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true }));
return true;`;

export async function editPointsStep(app: App, ctx: SelfTestContext, source: string): Promise<void> {
  const { copy, remove } = tempCopy(source, 'points');
  const log: string[] = [];
  try {
    await editPoints(new Editing(app), ctx, copy, log);
  } finally {
    ctx.write('points.txt', log.join('\n') + '\n');
    remove();
  }
}

async function editPoints(e: Editing, ctx: SelfTestContext, copy: string, log: string[]): Promise<void> {
  const { app } = e;
  await app.openPath(copy);
  const opened = await waitFor(60, () => booted(app) && e.s.document.holds.length >= 2 && !!app.editing.currentSpine);
  const hold = opened ? await e.firstHoldShowing('need1') : undefined;
  if (!ctx.check(!!hold && (await goToHold(app, hold.index)) && (await waitFor(10, () => e.overlayOn())), 'points: temp copy open at a hold showing #need1')) return;
  const scene = join(copy, 'scenes/dfb.html');
  const hash = () => createHash('sha256').update(readFileSync(scene)).digest('hex');
  const d = () => /<path(?: id="[^"]*")? d="([^"]*)" fill="none" stroke="#fff" stroke-width="5"/.exec(readFileSync(scene, 'utf8'))?.[1] ?? '';
  await app.editing.selectObject(CHECK_PATH);
  await app.dispatch({ type: 'diagram.editPoints' });
  const on = await waitFor(5, () => e.s.editing.nodes?.count === 3);
  if (!ctx.check(on, `points: Edit Points on ${e.sel?.id ?? 'nothing'} reports ${e.s.editing.nodes?.count ?? 'no'} vertices (want 3), status '${e.s.status}'`)) return;
  const hashes = [hash()], base = e.edits.state.applied;
  const ready = e.film.readyCount;
  const step = async (n: number, label: string, act: () => Promise<unknown>) => {
    await act();
    const ok = await e.waitForEdit(base + n, ready, false);
    hashes.push(hash());
    log.push(`${label}: ${d()} (${e.edits.undoTitle})`);
    return ok;
  };
  const dragged = await step(1, 'drag', () => e.press(NODE(1), -40, 40, true));
  ctx.check(dragged && /^M 113 80 L (?!121 88 )[-\d.]+ [-\d.]+ L 136 72$/.test(d()), `points: dragging vertex 2 rewrote only its numbers (d ${d()})`);
  const added = await step(2, 'add', () => e.call(DBL_BETWEEN_JS, { a: NODE(1), b: NODE(2) }));
  ctx.check(added && e.s.editing.nodes?.count === 4 && d().split(' L ').length === 4, `points: a double-click added a vertex (d ${d()}, ${e.s.editing.nodes?.count ?? 0} vertices)`);
  const removed = await step(3, 'remove', async () => { await e.press(NODE(2)); await e.key('Delete'); });
  ctx.check(removed && e.s.editing.nodes?.count === 3 && hashes[3] === hashes[1], `points: Delete removed the added vertex, back to the dragged bytes (d ${d()})`);
  ctx.check(JSON.stringify(e.edits.undoStack.map((u) => u.title)) === JSON.stringify(['Edit Shape', 'Edit Shape', 'Edit Shape']), `points: three undo steps ${JSON.stringify(e.edits.undoStack.map((u) => u.title))}`);
  for (let i = 2; i >= 0; i--) {
    const r = await e.edits.undo();
    await waitFor(30, () => !e.edits.state.busy);
    ctx.check(!!r && hash() === hashes[i], `points: undo ${3 - i} restored the bytes before that edit (d ${d()})`);
  }
  await shot(app, ctx, 'points-undone.png');
}

/** Convert to Connector (C5.17b): insert an arrow, drag its head onto #bugchip, check the connector, undo both. */
export async function convertArrowStep(app: App, ctx: SelfTestContext, source: string): Promise<void> {
  const { copy, remove } = tempCopy(source, 'convert');
  const e = new Editing(app);
  try {
    await app.openPath(copy);
    const opened = await waitFor(60, () => booted(app, copy) && !!app.editing.currentSpine);
    const hold = opened ? await e.firstHoldShowing('bugchip') : undefined;
    if (!ctx.check(!!hold, 'convert: temp copy opened at a hold showing #bugchip')) return;
    await goToHold(app, hold!.index);
    await waitFor(10, () => e.overlayOn());
    const start = sources(copy), root = String(await e.call("return document.getElementById('bugchip').closest('.scene').id"));
    const ready0 = e.film.readyCount, placing = buildFeature(app).placeArrow(root, { x1: 1400, y1: 250, x2: 1250, y2: 330 });
    const placed = await placing && await e.waitForEdit(1, ready0) && await waitFor(5, () => (e.sel?.cls ?? '').includes('x-arrow'));
    const id = e.sel?.id ?? '';
    if (!ctx.check(placed, `convert: an arrow was inserted and selected (#${id})`)) return;
    const ready1 = e.film.readyCount, chip = await e.call(CENTER_JS, { id: 'bugchip' }) as [number, number];
    await e.press('.sage-canvas-overlay .sc-end[data-end="to"]', chip[0] - 1250, chip[1] - 330);
    const converted = await e.waitForEdit(2, ready1);
    const scene = [...sources(copy).values()].map(String).find((t) => t.includes('id="bugchip"')) ?? '';
    const path = new RegExp(`<path\\b[^>]*\\bid="${id}"[^>]*>`).exec(scene)?.[0] ?? '';
    ctx.check(converted && path.includes('data-to="bugchip"') && !scene.includes(`class="x-arrow" id="${id}"`) && e.edits.undoTitle === 'Undo Convert to Connector',
      `convert: dropping the head on #bugchip made #${id} a connector to it, one undo step (${path || 'no path'}; undo ${e.edits.undoTitle ?? 'none'})`);
    for (let i = 0; i < 2; i++) {
      const ready = e.film.readyCount;
      if (!(await e.edits.undo())) break;
      await waitFor(30, () => e.film.readyCount > ready && !e.edits.state.busy);
    }
    const differ = differingFiles(start, sources(copy));
    ctx.check(differ.length === 0, `convert: undoing the convert and the insert restored every source file (${differ.length ? `differ: ${differ.join(', ')}` : 'identical'})`);
  } finally {
    remove();
  }
}
