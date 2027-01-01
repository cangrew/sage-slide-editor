// Self-test: direct building on a temp copy. At tools.d4c insert each Insert kind (text, box,
// ellipse, arrow, line): each is one undo step, shows at the hold and is gone at the next
// chapter's (checked only once the film engine runs builds, A3.7 and A3.8: every inserted object
// carries data-a, which talk.css hides until a build brings it in; until then it logs a skip). Drag the arrow's end handle (one Edit Arrow step), undo it; Ctrl+D the box through the
// build.duplicate command (a fresh id), undo it; each undo restores the files, checked by hash.
// Then undo the inserts one by one: each undo hashes as before its insert.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import type { Hold } from '@sage/app-core/talk-folder';
import type { App } from '../app.ts';
import { INSERT_KINDS, type InsertKind } from '../../shared/commands/build.ts';
import { objectsHaveFocus } from '../build/clipboard.ts';
import { sleep, waitFor, type SelfTestContext } from './runner.ts';
import { BUILDS_PLAY_JS, KEY_JS, OVERLAY_ON_JS, POINTER_JS, SELECT_JS, VISIBLE_JS } from './page-scripts.ts';
import { booted, canvasCall, goToHold, shot, sources, tempCopy } from './steps-canvas.ts';

const INSERT_BEAT = 'tools.d4c';
/** Stage px the arrow's end handle is dragged right. */
const END_DRAG_PX = 120;
/** Ms a seek's renders get to settle before a selection is made. */
const SETTLE_MS = 500;

/** One hash over the talk's source files (path and bytes, in path order). */
export function sourcesHash(root: string): string {
  const h = createHash('sha256');
  for (const [rel, data] of [...sources(root)].sort(([a], [b]) => a.localeCompare(b))) h.update(rel).update('\0').update(data).update('\0');
  return h.digest('hex');
}

class Building {
  constructor(readonly app: App, readonly copy: string) {}
  get s() { return this.app.store.state; }
  get sel() { return this.s.editing.selection?.id; }
  get film() { return this.app.canvas.filmHost!; }
  get edits() { return this.app.editing.edits; }
  hash() { return sourcesHash(this.copy); }
  call(body: string, args: Record<string, unknown> = {}) { return canvasCall(this.app, body, args); }
  async visible(id: string) { return (await this.call(VISIBLE_JS, { id })) === true; }

  /** Runs `act`, then waits for the canvas to reload with nothing busy and the overlay back. */
  async reloading(act: () => Promise<unknown>): Promise<boolean> {
    const ready = this.film.readyCount;
    await act();
    const ok = await waitFor(30, () => this.film.readyCount > ready && !this.edits.state.busy);
    await waitFor(5, async () => (await this.call(OVERLAY_ON_JS)) === true);
    await sleep(300);
    return ok && this.edits.lastError === undefined;
  }

  /** Undoes once; true when the files then hash to `want`. */
  async undoTo(want: string): Promise<boolean> {
    const ok = await this.reloading(() => this.edits.undo());
    return ok && this.hash() === want;
  }

  /**
   * Selects #id once the seek's renders have settled: a paused render drops a selection that does
   * not show (canvas.js revalidate), and an inserted object does not show until builds play.
   */
  async select(id: string): Promise<boolean> {
    await sleep(SETTLE_MS);
    await this.call(SELECT_JS, { id });
    return waitFor(5, () => this.sel === id);
  }
}

export async function buildStep(app: App, ctx: SelfTestContext, source: string): Promise<void> {
  const { copy, remove } = tempCopy(source, 'build');
  const log: string[] = [];
  try {
    await run(new Building(app, copy), ctx, log);
  } finally {
    ctx.write('build.txt', log.join('\n') + '\n');
    remove();
  }
}

async function run(b: Building, ctx: SelfTestContext, log: string[]): Promise<void> {
  const { app } = b;
  await app.openPath(b.copy);
  const opened = await waitFor(60, () => booted(app) && [b.copy, realpathSync(b.copy)].includes(b.s.document.talk?.root ?? '') && !!app.editing.currentSpine);
  if (!ctx.check(opened, 'build: temp copy opened')) return;
  const holds = b.s.document.holds;
  const at = holds.find((h) => h.beat === INSERT_BEAT);
  const next = at && holds.find((h) => h.index > at.index && h.chapter !== at.chapter);
  if (!at || !next) { ctx.log(`build: no ${INSERT_BEAT} hold with a next chapter, skipped`); return; }
  const start = b.hash();
  log.push(`start ${start}`);

  const probe = await b.call(BUILDS_PLAY_JS), buildsPlay = probe === 'yes';
  if (!ctx.check(probe === 'yes' || probe === 'no', `build: read whether the film engine runs builds (${String(probe)})`)) return;
  const skip = 'shown at the hold and gone at the next chapter: skipped: builds do not play yet (no runBuilds in the film engine)';
  if (!buildsPlay) { ctx.log(`build: ${skip}`); log.push(skip); }
  const ids = new Map<string, string>(), preInsert: string[] = [];
  for (const kind of INSERT_KINDS) {
    preInsert.push(b.hash());
    const id = await insert(b, ctx, kind, at, next, buildsPlay);
    if (!id) return;
    ids.set(kind, id);
  }
  await shot(app, ctx, 'build-inserted.png');
  if (!(await dragArrowEnd(b, ctx, ids.get('arrow')!, at, log))) return;
  if (!(await duplicate(b, ctx, ids.get('box')!, at, log))) return;

  // Undo i reverts the (n-1-i)th insert, so the files hash as just before that insert.
  for (let i = preInsert.length - 1; i >= 0; i--) {
    if (!ctx.check(await b.undoTo(preInsert[i]!), `build: one undo of Insert ${INSERT_KINDS[i]} restored the files as before it (by hash)`)) return;
  }
  const end = b.hash();
  log.push(`end ${end}`);
  ctx.check(end === start && !b.edits.canUndo, `build: ${ids.size} undos restored every source file (hash ${end === start ? 'matches' : 'differs'})`);
}

/**
 * Inserts `kind` at the hold `at`: one undo step, the new object selected, shown there and gone at
 * `next`. The film visits `next` either way; the shown and gone check runs only when `buildsPlay`.
 */
async function insert(b: Building, ctx: SelfTestContext, kind: InsertKind, at: Hold, next: Hold, buildsPlay: boolean): Promise<string | undefined> {
  await goToHold(b.app, at.index);
  const before = b.edits.undoStack.length, was = b.sel;
  const ok = await b.reloading(() => b.app.dispatch({ type: 'build.insert', kind }));
  const id = (await waitFor(5, () => !!b.sel && b.sel !== was)) ? b.sel : undefined;
  if (!ctx.check(ok && !!id && b.edits.undoStack.length === before + 1,
    `build: Insert ${kind} at ${at.beat} is one undo step that selects #${id ?? 'none'} (stack ${b.edits.undoStack.length - before}, error ${b.edits.lastError ?? b.s.error ?? 'none'}, status ${b.s.status ?? 'none'})`) || !id) return undefined;
  if (b.s.editing.textEditing !== null) await b.call(KEY_JS, { name: 'Escape' });
  await waitFor(5, () => b.s.editing.textEditing === null);
  const shown = await b.visible(id);
  await goToHold(b.app, next.index);
  await sleep(200);
  const gone = !(await b.visible(id));
  const what = `#${id} shows at ${at.beat} (${shown}) and is gone at the next chapter's ${next.beat ?? next.label} (${gone})`;
  if (buildsPlay) ctx.check(shown && gone, `build: ${what}`);
  else ctx.log(`build: skipped: builds do not play yet: ${what}`);
  return id;
}

/** Drags the arrow's end handle: one Edit Arrow step that changes the files; one undo restores them. */
async function dragArrowEnd(b: Building, ctx: SelfTestContext, id: string, at: Hold, log: string[]): Promise<boolean> {
  await goToHold(b.app, at.index);
  if (!ctx.check(await b.select(id), `build: selected the arrow #${id}`)) return false;
  const before = b.hash(), depth = b.edits.undoStack.length;
  const q = '.sage-canvas-overlay .sc-end[data-end="to"]';
  const ok = await b.reloading(() => b.call(POINTER_JS, { q, dx: END_DRAG_PX, dy: 0, nosnap: true }));
  const title = b.edits.undoStack.at(-1)?.title;
  ctx.check(ok && b.hash() !== before && b.edits.undoStack.length === depth + 1 && title === 'Edit Arrow' && b.sel === id,
    `build: dragging #${id}'s end handle was one '${title ?? 'none'}' step (stack ${b.edits.undoStack.length - depth}) with the arrow still selected (${b.sel ?? 'none'})`);
  await shot(b.app, ctx, 'build-arrow.png');
  const undone = await b.undoTo(before);
  log.push(`arrow drag: ${title ?? 'none'}, undone ${undone}`);
  return ctx.check(undone, `build: one undo of the endpoint drag restored the files (by hash)`);
}

/**
 * Ctrl+D on `id` through the build.duplicate command its accelerator runs (so the focus gate runs
 * too): a copy with a fresh id, selected; one undo restores the files.
 */
async function duplicate(b: Building, ctx: SelfTestContext, id: string, at: Hold, log: string[]): Promise<boolean> {
  await goToHold(b.app, at.index);
  if (!ctx.check(await b.select(id), `build: selected #${id} to duplicate`)) return false;
  if (!ctx.check(await objectsHaveFocus(), 'build: the canvas objects have the focus for Ctrl+D (no text field or other window has it)')) return false;
  const before = b.hash(), files = [...sources(b.copy).values()].map((d) => d.toString('utf8'));
  const ok = await b.reloading(() => b.app.dispatch({ type: 'build.duplicate' }));
  const copyId = (await waitFor(5, () => !!b.sel && b.sel !== id)) ? b.sel : undefined;
  const fresh = !!copyId && !files.some((f) => f.includes(`id="${copyId}"`));
  const onCanvas = (await b.call('return !!document.getElementById(id)', { id: copyId ?? '' })) === true;
  ctx.check(ok && fresh && onCanvas, `build: Ctrl+D on #${id} made #${copyId ?? 'none'}, an id no source file had, on the canvas (${onCanvas}; error ${b.edits.lastError ?? b.s.error ?? 'none'}, status ${b.s.status ?? 'none'})`);
  const undone = await b.undoTo(before);
  log.push(`duplicate: #${id} -> #${copyId ?? 'none'}, undone ${undone}`);
  return ctx.check(undone, 'build: one undo of the duplicate restored the files (by hash)');
}
