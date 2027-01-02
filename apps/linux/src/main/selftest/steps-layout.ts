// Self-test: the layout tools on a temp copy (D7.2). In the dfb chapter, select #need1, #need2
// and #need3 as a set (the inspector says '3 objects'), align their tops and distribute them
// across; group #need1 and #need2 (an x-group the app made) and ungroup it; undo all four and
// check every source file is byte-identical to the start. Then reveal the hidden #fifty-n from
// Layers (it seeks to a hold that shows it), and check Ctrl+A in a text field selects the field's
// text, not the canvas objects, while Ctrl+A outside it selects every object (D7.2). Rotation
// and arrows (D7.3): turn #need3 45 degrees with the rotate handle and undo it byte-identically,
// type 30 in the inspector's Rotation field, turn #need1 and #need2 as a set and undo once, and
// draw an arrow from #need1 to #need2 with the arrow tool, check the selected x-arrow has no
// rotate handle or Rotation field, and undo it.
import { Menu } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArrangeItem } from '@sage/app-core/arrange';
import type { App } from '../app.ts';
import { SELECT_ALL_MENU_ID } from '../menu.ts';
import { selectedIds } from '../../shared/state.ts';
import { OVERLAY_ON_JS } from './page-scripts.ts';
import { sleep, waitFor, type FeatureSteps, type SelfTestContext } from './runner.ts';
import { booted, canvasCall, goToHold, shot, sources, tempCopy } from './steps-canvas.ts';

const NEEDS = ['need1', 'need2', 'need3'];
const TOL = 1.5; // stage px an arranged box may be off by (CSS px are rounded)
const X_FIELD = JSON.stringify('[data-id="inspector.x"]');
const ROT_FIELD = JSON.stringify('[data-id="inspector.rotate"]');
const ROT_RADIUS = 300; // stage px from the turn centre to where a rotate drag ends
const RESTORE_SETTLE_MS = 300; // a reload's selection restore, or a handle that should not show, has landed by now
/** The rotate handle's client centre (a) and where a drag to `deg` degrees about the ids' centre ends (b); null without a handle. */
const ROT_JS = `const C = SageCanvas, g = C.geom(), els = ids.map((id) => document.getElementById(id));
const h = document.querySelector('.sage-canvas-overlay .sc-rot');
if (!h || h.style.display === 'none' || els.some((el) => !el)) return null;
const f = els.length === 1 ? C.frameOf(els[0]) : C.setFrame(els), t = deg * Math.PI / 180, r = h.getBoundingClientRect();
return { a: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
  b: { x: g.x + (f.cx + radius * Math.sin(t)) * g.k, y: g.y + (f.cy - radius * Math.cos(t)) * g.k } };`;
/** The client centres of #from and #to. */
const CENTRES_JS = `const c = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
return { a: c(from), b: c(to) };`;
/** True when the arrow #id's ends lie (within tol) in the stage boxes of #from and #to. */
const ENDS_JS = `const C = SageCanvas, ends = C.arrowEnds(document.getElementById(id));
const inBox = (q, el) => { const r = C.rectOf(el); return q.x >= r.x - tol && q.y >= r.y - tol && q.x <= r.x + r.w + tol && q.y <= r.y + r.h + tol; };
return !!ends && inBox(ends.from, document.getElementById(from)) && inBox(ends.to, document.getElementById(to));`;
/** A pointer drag from client point a to b, pressed on what is under a. */
const DRAG_JS = `const t = document.elementFromPoint(a.x, a.y);
if (!t) return false;
const ev = (type, p) => new PointerEvent(type, { clientX: p.x, clientY: p.y, button: 0, buttons: type === 'pointerup' ? 0 : 1,
  bubbles: true, cancelable: true, pointerId: 1, isPrimary: true });
t.dispatchEvent(ev('pointerdown', a));
for (let i = 1; i <= 4; i++) t.dispatchEvent(ev('pointermove', { x: a.x + (b.x - a.x) * i / 4, y: a.y + (b.y - a.y) * i / 4 }));
t.dispatchEvent(ev('pointerup', b));
return true;`;
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && b.every((x) => a.includes(x));

class Layout {
  constructor(readonly app: App, readonly copy: string) {}
  get s() { return this.app.store.state; }
  get ids() { return selectedIds(this.s.editing); }
  get edits() { return this.app.editing.edits; }
  get scene() { return readFileSync(join(this.copy, 'scenes/dfb.html'), 'utf8'); }
  page(js: string) { return this.app.window!.webContents.executeJavaScript(js, true) as Promise<unknown>; }
  async items(): Promise<ArrangeItem[]> { return (await this.app.canvas.overlay?.arrangeItems()) ?? []; }
  /** The computed rotate of each id on the canvas. */
  async rotates(ids: readonly string[]): Promise<unknown> {
    return canvasCall(this.app, 'return ids.map((id) => getComputedStyle(document.getElementById(id)).rotate);', { ids });
  }
  /** Drags the rotate handle of the selected ids to `deg` degrees; false when no handle shows. */
  async turn(ids: readonly string[], deg: number): Promise<boolean> {
    const at = await canvasCall(this.app, ROT_JS, { ids, deg, radius: ROT_RADIUS });
    return !!at && (await canvasCall(this.app, DRAG_JS, at as Record<string, unknown>)) === true;
  }
  /** Waits for one more applied edit than `base`, with none in flight. */
  applied(base: number): Promise<boolean> {
    return waitFor(30, () => this.edits.state.applied > base && !this.edits.state.busy);
  }
  /** Undoes the last edit, as Ctrl+Z does, and waits for the reloaded canvas to restore its overlay and selection. */
  async undo(): Promise<boolean> {
    const ready = this.app.canvas.filmHost!.readyCount;
    if (!this.edits.canUndo) return false;
    await this.app.dispatch({ type: 'edit.undo' });
    const ok = await waitFor(30, () => this.app.canvas.filmHost!.readyCount > ready && !this.edits.state.busy);
    const overlayOn = await waitFor(5, async () => (await canvasCall(this.app, OVERLAY_ON_JS)) === true);
    await sleep(RESTORE_SETTLE_MS);
    return ok && overlayOn;
  }
  /** The source files that differ from `start`. */
  differing(start: Map<string, Buffer>): string[] {
    const end = sources(this.copy);
    return [...new Set([...start.keys(), ...end.keys()])].filter((k) => !start.get(k)?.equals(end.get(k) ?? Buffer.alloc(0)));
  }
  /** Clicks Edit > Select All, the item Ctrl+A fires; false when the menu has no such item. */
  selectAll(): boolean {
    const item = Menu.getApplicationMenu()?.getMenuItemById(SELECT_ALL_MENU_ID);
    // The hidden self-test window has no focus, so pass it as Electron passes the focused window.
    item?.click(undefined, this.app.window, this.app.window?.webContents);
    return !!item;
  }

  async holdShowing(ids: readonly string[]): Promise<number | undefined> {
    for (const h of this.s.document.holds) {
      const js = 'T.seek(t); return ids.every((id) => SageCanvas.visible(document.getElementById(id)));';
      if ((await canvasCall(this.app, js, { t: h.at, ids })) === true) return h.index;
    }
    return undefined;
  }

  /** Runs `cmd`, then waits for one more applied edit and for `done` to hold on the canvas. */
  async edit(type: 'layout.align' | 'layout.distribute' | 'layout.group' | 'layout.ungroup', done: () => Promise<boolean> | boolean): Promise<boolean> {
    const base = this.edits.state.applied;
    if (type === 'layout.align') await this.app.dispatch({ type, edge: 'top', to: 'selection' });
    else if (type === 'layout.distribute') await this.app.dispatch({ type, axis: 'horizontal' });
    else await this.app.dispatch({ type });
    return waitFor(30, async () => this.edits.state.applied > base && !this.edits.state.busy && (await done()));
  }
}

export async function layoutStep(app: App, ctx: SelfTestContext, source: string): Promise<void> {
  if (app.store.state.document.talk?.kind !== 'beatFormat') return;
  const { copy, remove } = tempCopy(source, 'layout');
  const start = sources(copy);
  try {
    const l = new Layout(app, copy);
    await app.openPath(copy);
    const opened = await waitFor(60, () => booted(app) && l.s.document.talk?.root.endsWith('/talk') === true && !!app.editing.currentSpine);
    if (!ctx.check(opened, 'layout: temp copy opened')) return;
    if (await arrange(l, ctx)) await undoAll(l, ctx, start);
    await reveal(l, ctx);
    await selectAllRouting(l, ctx);
    if (await rotateOne(l, ctx, start)) await rotateSet(l, ctx, start);
    await drawArrow(l, ctx, start);
  } finally {
    remove();
  }
}

async function arrange(l: Layout, ctx: SelfTestContext): Promise<boolean> {
  const hold = await l.holdShowing(NEEDS);
  if (!ctx.check(hold !== undefined && (await goToHold(l.app, hold)), 'layout: a hold where #need1, #need2 and #need3 show')) return false;
  await l.app.dispatch({ type: 'canvas.selectMany', ids: NEEDS });
  const header = async () => String(await l.page(`document.querySelector('[data-id="inspector.multi"]')?.textContent ?? ''`));
  const picked = await waitFor(10, async () => same(l.ids, NEEDS) && (await header()) === '3 objects');
  ctx.check(picked, `layout: the three needs are selected as a set and the inspector says '${await header()}'`);

  const tops = async () => { const i = await l.items(); return i.length === 3 && i.every((x) => Math.abs(x.rect.y - i[0]!.rect.y) <= TOL); };
  const aligned = await l.edit('layout.align', tops);
  ctx.check(aligned && same(l.ids, NEEDS), `layout: Align Top lined up the set's tops (${JSON.stringify((await l.items()).map((i) => [i.id, i.rect.y]))})`);

  const gaps = async () => {
    const i = [...(await l.items())].sort((a, b) => a.rect.x - b.rect.x);
    const g = i.slice(1).map((x, n) => x.rect.x - i[n]!.rect.x - i[n]!.rect.w);
    return i.length === 3 && Math.abs(g[0]! - g[1]!) <= TOL;
  };
  const spread = await l.edit('layout.distribute', gaps);
  ctx.check(spread, `layout: Distribute Horizontally gave equal gaps (${JSON.stringify((await l.items()).map((i) => [i.id, i.rect.x, i.rect.w]))})`);
  await shot(l.app, ctx, 'layout-arranged.png');

  await l.app.dispatch({ type: 'canvas.selectMany', ids: ['need1', 'need2'] });
  await waitFor(10, () => same(l.ids, ['need1', 'need2']));
  const wrapper = () => l.s.editing.selection;
  const grouped = await l.edit('layout.group', () => wrapper()?.cls === 'x-group' && l.ids.length === 1);
  const w = wrapper()?.id ?? '';
  ctx.check(grouped && wrapper()?.made === 'app' && new RegExp(`<div id="${w}" class="x-group" data-made="app"[^>]*>\\s*<div class="needg" id="need1"`).test(l.scene),
    `layout: Group wrapped #need1 and #need2 in #${w || '?'} (class x-group, data-made app) and selected it`);
  const ungrouped = await l.edit('layout.ungroup', () => same(l.ids, ['need1', 'need2']));
  ctx.check(ungrouped && !l.scene.includes('x-group'), `layout: Ungroup removed the wrapper and selected its children (${JSON.stringify(l.ids)})`);
  return true;
}

async function undoAll(l: Layout, ctx: SelfTestContext, start: Map<string, Buffer>): Promise<void> {
  const titles = l.edits.undoStack.map((u) => u.title);
  for (let i = 0; i < titles.length && (await l.undo()); i++);
  await sleep(500);
  const differing = l.differing(start);
  ctx.check(titles.length === 4 && differing.length === 0 && !l.edits.canUndo,
    `layout: undoing ${JSON.stringify(titles)} left every source file byte-identical (${differing.length ? `differ: ${differing.join(', ')}` : `${start.size} files`})`);
}

/** Clicking the hidden #fifty-n in Layers seeks to a hold that shows it and selects it. */
async function reveal(l: Layout, ctx: SelfTestContext): Promise<void> {
  const first = l.s.document.holds.find((h) => h.chapter === 'dfb');
  if (!ctx.check(!!first && (await goToHold(l.app, first.index)), 'layout: the dfb chapter')) return;
  const row = () => l.s.layers.rows.find((r) => r.id === 'fifty-n');
  const listed = await waitFor(10, () => l.s.layers.chapter === 'dfb' && !!row());
  const before = l.s.playback.selectedHold;
  const hidden = (await canvasCall(l.app, "return SageCanvas.visible(document.getElementById('fifty-n'))")) === false;
  ctx.check(listed && hidden, `layout: Layers lists #fifty-n (range ${row()?.range ?? '-'}), hidden at hold ${before}`);
  await l.app.dispatch({ type: 'layers.select', id: 'fifty-n' });
  const shown = await waitFor(10, async () => l.s.editing.selection?.id === 'fifty-n'
    && (await canvasCall(l.app, "return SageCanvas.visible(document.getElementById('fifty-n'))")) === true);
  ctx.check(shown && l.s.playback.selectedHold !== before,
    `layout: selecting #fifty-n in Layers sought to hold ${l.s.playback.selectedHold} where it shows and selected it (selection ${l.s.editing.selection?.id ?? 'none'})`);
  await shot(l.app, ctx, 'layout-fifty.png');
}

/** Ctrl+A (Edit > Select All) in the inspector's X field selects its text; with no field focused it selects every object. */
async function selectAllRouting(l: Layout, ctx: SelfTestContext): Promise<void> {
  const id = l.s.editing.selection?.id;
  const focused = await l.page(`(() => { const f = document.querySelector(${X_FIELD}); if (!f) return false;
    f.focus(); f.setSelectionRange(0, 0); return document.activeElement === f; })()`);
  const inField = focused === true && l.selectAll();
  const range = async () => String(await l.page(`(() => { const f = document.querySelector(${X_FIELD});
    return f ? [f.selectionStart, f.selectionEnd, f.value.length].join(' ') : ''; })()`));
  const whole = await waitFor(5, async () => { const [a, b, n] = (await range()).split(' ').map(Number); return a === 0 && b === n && n! > 0; });
  await sleep(300); // a wrong route would have reached the canvas by now
  ctx.check(inField && whole && l.s.editing.selection?.id === id && l.ids.length === 1,
    `layout: Ctrl+A in the X field selected its text (${await range()}), the canvas kept #${id ?? '?'} alone (${JSON.stringify(l.ids)})`);
  await l.page(`document.querySelector(${X_FIELD})?.blur(); true`);
  const shown = await canvasCall(l.app, 'return SageCanvas.objectsIn(null).map((el) => el.id)');
  const expected = Array.isArray(shown) ? shown.map(String) : [];
  const onCanvas = l.selectAll();
  const all = await waitFor(5, () => same(l.ids, expected));
  ctx.check(onCanvas && all && expected.length > 1,
    `layout: Ctrl+A with no field focused selected every object the canvas shows (${JSON.stringify(l.ids)} of ${JSON.stringify(expected)})`);
}

const top = (l: Layout) => l.edits.undoStack.at(-1)?.title ?? 'none';
const differs = (l: Layout, start: Map<string, Buffer>) => l.differing(start).join(', ') || 'none differ';
const rotated = (l: Layout, deg: number) => new RegExp(`id="need3" data-a style="[^"]*rotate:\\s*${deg}deg`).test(l.scene);

/** Turns #need3 45 degrees with the handle and undoes it, then types 30 in the Rotation field and undoes that. */
async function rotateOne(l: Layout, ctx: SelfTestContext, start: Map<string, Buffer>): Promise<boolean> {
  const hold = await l.holdShowing(NEEDS);
  if (!ctx.check(hold !== undefined && (await goToHold(l.app, hold)), 'rotate: a hold where the needs show')) return false;
  await l.app.dispatch({ type: 'canvas.selectObject', id: 'need3' });
  const picked = await waitFor(10, () => l.s.editing.selection?.id === 'need3' && l.s.editing.selection.rotatable === true);
  const base = l.edits.state.applied;
  const turned = picked && (await l.turn(['need3'], 45)) && (await l.applied(base));
  const css = JSON.stringify(await l.rotates(['need3']));
  ctx.check(turned && css === '["45deg"]' && l.s.editing.selection?.rotate === 45 && top(l) === 'Rotate' && rotated(l, 45),
    `rotate: the handle turned #need3 to a computed rotate of ${css} (${top(l)})`);
  ctx.check((await l.undo()) && !l.differing(start).length, `rotate: undoing the turn left every source file byte-identical (${differs(l, start)})`);

  const field = await waitFor(10, async () => l.s.editing.selection?.id === 'need3' && (await l.page(`!!document.querySelector(${ROT_FIELD})`)) === true);
  const before = l.edits.state.applied;
  await l.page(`(() => { const f = document.querySelector(${ROT_FIELD}); f.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(f, '30');
    return f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await l.page(`document.querySelector(${ROT_FIELD}).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
  const typed = field && (await l.applied(before)) && (await waitFor(10, async () => JSON.stringify(await l.rotates(['need3'])) === '["30deg"]'));
  ctx.check(typed && rotated(l, 30), `rotate: typing 30 in the Rotation field turned #need3 to ${JSON.stringify(await l.rotates(['need3']))}`);
  await l.page(`document.querySelector(${ROT_FIELD})?.blur(); true`);
  return ctx.check((await l.undo()) && !l.differing(start).length, `rotate: undoing the Rotation field left the sources byte-identical (${differs(l, start)})`);
}

/** Turns #need1 and #need2 as a set 90 degrees about their union centre, one step that one undo reverts. */
async function rotateSet(l: Layout, ctx: SelfTestContext, start: Map<string, Buffer>): Promise<void> {
  const pair = ['need1', 'need2'];
  await l.app.dispatch({ type: 'canvas.selectMany', ids: pair });
  const picked = await waitFor(10, async () => same(l.ids, pair) && (await canvasCall(l.app, ROT_JS, { ids: pair, deg: 0, radius: ROT_RADIUS })) !== null);
  const base = l.edits.state.applied;
  const turned = picked && (await l.turn(pair, 90)) && (await l.applied(base));
  const css = JSON.stringify(await l.rotates(pair));
  ctx.check(turned && css === '["90deg","90deg"]' && top(l) === 'Rotate 2 Objects', `rotate: the set's handle turned #need1 and #need2 to ${css} (${top(l)})`);
  ctx.check((await l.undo()) && !l.differing(start).length, `rotate: one undo put both back byte-identically (${differs(l, start)})`);
}

/** Draws an arrow from #need1 to #need2 with the arrow tool; the new x-arrow has no rotate handle or Rotation field; undo. */
async function drawArrow(l: Layout, ctx: SelfTestContext, start: Map<string, Buffer>): Promise<void> {
  const hold = await l.holdShowing(NEEDS);
  if (!ctx.check(hold !== undefined && (await goToHold(l.app, hold)), 'arrow: a hold where the needs show')) return;
  await l.app.dispatch({ type: 'layout.tool', kind: 'arrow' });
  const armed = await waitFor(5, () => l.s.editing.tool === 'arrow');
  const ends = await canvasCall(l.app, CENTRES_JS, { from: 'need1', to: 'need2' });
  const base = l.edits.state.applied;
  const drawn = armed && (await canvasCall(l.app, DRAG_JS, ends as Record<string, unknown>)) === true && (await l.applied(base));
  const picked = await waitFor(30, () => l.s.editing.selection?.cls?.split(' ').includes('x-arrow') === true);
  const id = l.s.editing.selection?.id ?? '';
  const spans = (await canvasCall(l.app, ENDS_JS, { id, from: 'need1', to: 'need2', tol: TOL })) === true;
  ctx.check(drawn && picked && spans && !!id && l.scene.includes(`id="${id}"`), `arrow: the tool drew #${id || '?'} from #need1 to #need2 and selected it (${top(l)})`);
  await sleep(RESTORE_SETTLE_MS);
  const bare = (await canvasCall(l.app, ROT_JS, { ids: [id], deg: 0, radius: ROT_RADIUS })) === null
    && (await l.page(`!document.querySelector(${ROT_FIELD}) && !!document.querySelector(${X_FIELD})`)) === true;
  ctx.check(picked && bare && l.s.editing.selection?.rotatable === false, 'arrow: the selected x-arrow shows no rotate handle and no Rotation field');
  ctx.check((await l.undo()) && !l.differing(start).length, `arrow: undoing the arrow left every source file byte-identical (${differs(l, start)})`);
}

export const layoutSteps: FeatureSteps = { afterEdit: [['layout', layoutStep]] };
