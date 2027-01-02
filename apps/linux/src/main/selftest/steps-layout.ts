// Self-test: the layout tools on a temp copy (D7.2). In the dfb chapter, select #need1, #need2
// and #need3 as a set (the inspector says '3 objects'), align their tops and distribute them
// across; group #need1 and #need2 (an x-group the app made) and ungroup it; undo all four and
// check every source file is byte-identical to the start. Then reveal the hidden #fifty-n from
// Layers (it seeks to a hold that shows it), and check Ctrl+A in a text field selects the field's
// text, not the canvas objects, while Ctrl+A outside it selects every object.
import { Menu } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArrangeItem } from '@sage/app-core/arrange';
import type { App } from '../app.ts';
import { SELECT_ALL_MENU_ID } from '../menu.ts';
import { selectedIds } from '../../shared/state.ts';
import { sleep, waitFor, type FeatureSteps, type SelfTestContext } from './runner.ts';
import { booted, canvasCall, goToHold, shot, sources, tempCopy } from './steps-canvas.ts';

const NEEDS = ['need1', 'need2', 'need3'];
const TOL = 1.5; // stage px an arranged box may be off by (CSS px are rounded)
const X_FIELD = JSON.stringify('[data-id="inspector.x"]');
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && b.every((x) => a.includes(x));

class Layout {
  constructor(readonly app: App, readonly copy: string) {}
  get s() { return this.app.store.state; }
  get ids() { return selectedIds(this.s.editing); }
  get edits() { return this.app.editing.edits; }
  get scene() { return readFileSync(join(this.copy, 'scenes/dfb.html'), 'utf8'); }
  page(js: string) { return this.app.window!.webContents.executeJavaScript(js, true) as Promise<unknown>; }
  async items(): Promise<ArrangeItem[]> { return (await this.app.canvas.overlay?.arrangeItems()) ?? []; }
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
  for (let i = 0; i < titles.length; i++) {
    const ready = l.app.canvas.filmHost!.readyCount;
    if (!l.edits.canUndo) break;
    await l.app.dispatch({ type: 'edit.undo' }); // as Ctrl+Z does
    await waitFor(30, () => l.app.canvas.filmHost!.readyCount > ready && !l.edits.state.busy);
  }
  await sleep(500);
  const end = sources(l.copy);
  const differing = [...new Set([...start.keys(), ...end.keys()])].filter((k) => !start.get(k)?.equals(end.get(k) ?? Buffer.alloc(0)));
  ctx.check(titles.length === 4 && differing.length === 0 && !l.edits.canUndo,
    `layout: undoing ${JSON.stringify(titles)} left every source file byte-identical (${differing.length ? `differ: ${differing.join(', ')}` : `${end.size} files`})`);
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

export const layoutSteps: FeatureSteps = { afterEdit: [['layout', layoutStep]] };
