// Self-test: direct building on a temp copy. At tools.d4c insert each Insert kind (text, box,
// ellipse, arrow, line): each is one undo step, shows at the hold and is gone at the next
// chapter's (checked only once the film engine runs builds, A3.7 and A3.8: every inserted object
// carries data-a, which talk.css hides until a build brings it in; until then it logs a skip). Drag the arrow's end handle (one Edit Arrow step), undo it; Ctrl+D the box through the
// build.duplicate command (a fresh id), undo it; each undo restores the files, checked by hash.
// Then undo the inserts one by one: each undo hashes as before its insert. Then each of these is
// one undo step, and one undo restores the files: Delete #c5-eye, a theme fill on it, Send to Back
// on #bugchip, a new arrow's head and its colour (then the arrow is undone too), and Insert Image
// of ucf.png (and the wide umn.png) through a stubbed open dialog, at the file's aspect ratio; with
// the image in, talk.build (which validates) reports no error the talk did not have at the start.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { dialog } from 'electron';
import { element } from '@sage/app-core/build-protocol';
import { editOpTitle, type EditOp } from '@sage/app-core/edit-protocol';
import type { Hold } from '@sage/app-core/talk-folder';
import { arrowColorOp, arrowHeadOp, arrowValues, fillBorderOp, inlineFillToken } from '../../renderer/src/thumbs/inspector-model.ts';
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
/** What the style steps change: an element at tools.d4c, and the chip Arrange sends back at dfb.needs. */
const EYE = 'c5-eye', CHIP = 'bugchip', ARRANGE_BEAT = 'dfb.needs';
const FILL_TOKEN = '--a1', ARROW_COLOR = '#d70015';
/** ucf.png is square, so umn.png (799x205) also checks that the insert keeps a wide file's aspect. */
const IMAGES = ['assets/ucf.png', 'assets/umn.png'];
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IMG_IDS_JS = 'return [...document.querySelectorAll("img[id]")].map((e) => e.id)';
/** How far an inserted image's width over height may be from the file's, as a fraction (its box is in whole px). */
const ASPECT_SLACK = 0.02;

/** One hash over the talk's source files (path and bytes, in path order), leaving out `skip`. */
export function sourcesHash(root: string, skip: ReadonlySet<string> = new Set()): string {
  const h = createHash('sha256');
  for (const [rel, data] of [...sources(root)].sort(([a], [b]) => a.localeCompare(b))) {
    if (!skip.has(rel)) h.update(rel).update('\0').update(data).update('\0');
  }
  return h.digest('hex');
}

class Building {
  constructor(readonly app: App, readonly copy: string) {}
  get s() { return this.app.store.state; }
  get sel() { return this.s.editing.selection?.id; }
  get film() { return this.app.canvas.filmHost!; }
  get edits() { return this.app.editing.edits; }
  hash(skip?: ReadonlySet<string>) { return sourcesHash(this.copy, skip); }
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

  /** Undoes once; true when the files (but `skip`) then hash to `want`. */
  async undoTo(want: string, skip?: ReadonlySet<string>): Promise<boolean> {
    const ok = await this.reloading(() => this.edits.undo());
    return ok && this.hash(skip) === want;
  }

  /** #id's html as talk.element reads it from the files, or '' when it cannot. */
  async html(id: string): Promise<string> {
    const client = this.app.sidecar.current?.client;
    try { return client ? (await element(client, id)).html : ''; } catch { return ''; }
  }

  /** The error diagnostics of talk.build, which validates the talk first (undefined when it fails). */
  async errors(): Promise<string[] | undefined> {
    try {
      const r = await this.app.sidecar.current?.client.build();
      return r?.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message} (${d.file ?? 'no file'})`);
    } catch { return undefined; }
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
  const start = b.hash(), baseline = await b.errors();
  log.push(`start ${start}`, `errors at start: ${baseline?.join('; ') || (baseline ? 'none' : 'no answer')}`);
  if (!ctx.check(!!baseline, 'build: talk.build answered with the talk\'s diagnostics') || !baseline) return;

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
  if (!ctx.check(end === start && !b.edits.canUndo, `build: ${ids.size} undos restored every source file (hash ${end === start ? 'matches' : 'differs'})`)) return;
  if (!(await deleteAndFill(b, ctx, at))) return;
  if (!(await arrange(b, ctx))) return;
  if (!(await arrowStyle(b, ctx, at))) return;
  for (const image of IMAGES) if (!(await insertImage(b, ctx, at, image, baseline, log))) return;
}

/** Each diagnostic in `now` that occurs more times than in `was`. */
function newErrors(was: readonly string[], now: readonly string[]): string[] {
  const count = (list: readonly string[], key: string) => list.filter((e) => e === key).length;
  return [...new Set(now)].filter((key) => count(now, key) > count(was, key));
}

/**
 * Runs `act`: it must be one undo step titled `title` that changes the files and passes `landed`;
 * then one undo restores them (by hash). With `keepNew`, files it added (a new asset) stay.
 */
async function oneStep(b: Building, ctx: SelfTestContext, what: string, title: string, act: () => Promise<unknown>, landed: () => Promise<boolean>, keepNew = false): Promise<boolean> {
  const had = new Set(sources(b.copy).keys()), before = b.hash(), depth = b.edits.undoStack.length;
  const ok = await b.reloading(act);
  const step = b.edits.undoStack.at(-1)?.title;
  // No new step: an undo now would pop an earlier one (the arrow's insert) and mislead.
  if (b.edits.undoStack.length !== depth + 1) return ctx.check(false, `build: ${what} added ${b.edits.undoStack.length - depth} undo steps, not one (error ${b.edits.lastError ?? b.s.error ?? 'none'})`);
  const seen = ok && (await landed());
  ctx.check(seen && step === title && b.edits.undoStack.length === depth + 1 && b.hash() !== before,
    `build: ${what} is one '${step ?? 'none'}' step (want '${title}', stack ${b.edits.undoStack.length - depth}, landed ${seen}; error ${b.edits.lastError ?? b.s.error ?? 'none'}, status ${b.s.status ?? 'none'})`);
  const added = new Set(keepNew ? [...sources(b.copy).keys()].filter((rel) => !had.has(rel)) : []);
  return ctx.check(await b.undoTo(before, added), `build: one undo of ${what} restored the files (by hash${added.size ? `, keeping ${[...added].join(', ')}` : ''})`);
}

const applying = (b: Building, op: EditOp) => () => b.app.editing.apply(op);

/** Deletes #c5-eye (gone from the canvas), then gives it a theme-token fill; each is undone. */
async function deleteAndFill(b: Building, ctx: SelfTestContext, at: Hold): Promise<boolean> {
  await goToHold(b.app, at.index);
  if (!ctx.check(await b.select(EYE), `build: selected #${EYE} to delete`)) return false;
  const gone = async () => (await b.call('return !document.getElementById(id)', { id: EYE })) === true;
  if (!(await oneStep(b, ctx, `Delete of #${EYE}`, 'Delete', () => b.app.dispatch({ type: 'build.delete' }), gone))) return false;
  const fill = fillBorderOp([EYE], { fill: `var(${FILL_TOKEN})` })!;
  const filled = async () => inlineFillToken(await b.html(EYE))?.name === FILL_TOKEN;
  return oneStep(b, ctx, `a ${FILL_TOKEN} fill on #${EYE}`, editOpTitle(fill), applying(b, fill), filled);
}

/** Send to Back on #bugchip, whose z-index:1 a plain move would not beat: first among its siblings after. */
async function arrange(b: Building, ctx: SelfTestContext): Promise<boolean> {
  const hold = b.s.document.holds.find((h) => h.beat === ARRANGE_BEAT);
  if (!hold) { ctx.log(`build: no ${ARRANGE_BEAT} hold, Arrange skipped`); return true; }
  await goToHold(b.app, hold.index);
  if (!ctx.check(await b.select(CHIP), `build: selected #${CHIP} to arrange`)) return false;
  const back = async () => (await b.app.canvas.overlay?.stack(CHIP))?.[0]?.id === CHIP;
  return oneStep(b, ctx, `Send to Back on #${CHIP}`, 'Arrange', () => b.app.dispatch({ type: 'build.arrange', to: 'back' }), back);
}

/** Inserts an arrow, changes its head and then its colour (each undone, read back from the file), then undoes the arrow. */
async function arrowStyle(b: Building, ctx: SelfTestContext, at: Hold): Promise<boolean> {
  await goToHold(b.app, at.index);
  const before = b.hash(), was = b.sel;
  const ok = await b.reloading(() => b.app.dispatch({ type: 'build.insert', kind: 'arrow' }));
  const id = (await waitFor(5, () => !!b.sel && b.sel !== was)) ? b.sel : undefined;
  const v = id ? arrowValues(await b.html(id)) : null;
  if (!ctx.check(ok && !!v, `build: inserted the arrow #${id ?? 'none'}, whose markup the Arrow section reads`) || !id || !v) return false;
  const read = async () => arrowValues(await b.html(id));
  const head = v.head === 'both' ? 'none' : 'both', headOp = arrowHeadOp(id, v, head), colorOp = arrowColorOp(id, ARROW_COLOR);
  const styled = (await oneStep(b, ctx, `head ${head} on #${id}`, editOpTitle(headOp), applying(b, headOp), async () => (await read())?.head === head))
    && (await oneStep(b, ctx, `colour ${ARROW_COLOR} on #${id}`, editOpTitle(colorOp), applying(b, colorOp), async () => (await read())?.color === ARROW_COLOR));
  return styled && ctx.check(await b.undoTo(before), `build: one undo of the arrow #${id} restored the files (by hash)`);
}

/** Runs `act` with the open dialog answering `file` (the self-test shows no window to choose in). */
async function choosing<T>(file: string, act: () => Promise<T>): Promise<T> {
  const real = dialog.showOpenDialog;
  dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as typeof dialog.showOpenDialog;
  try { return await act(); } finally { dialog.showOpenDialog = real; }
}

/** The px width and height in an element's inline style, or undefined. */
function boxOf(html: string): { w: number; h: number } | undefined {
  const px = (k: string) => Number(new RegExp(`[;"\\s]${k}\\s*:\\s*([\\d.]+)px`).exec(html)?.[1]);
  const w = px('width'), h = px('height');
  return w > 0 && h > 0 ? { w, h } : undefined;
}

/** The width and height in a PNG's IHDR, or undefined when `file` is missing or not a PNG. */
function pngSize(file: string): { w: number; h: number } | undefined {
  const png = existsSync(file) ? readFileSync(file) : undefined;
  return png && png.length >= 24 && png.subarray(0, 8).equals(PNG_SIGNATURE) ? { w: png.readUInt32BE(16), h: png.readUInt32BE(20) } : undefined;
}

/** The ids of the <img>s on the canvas. */
async function imgIds(b: Building): Promise<string[]> {
  const ids = await b.call(IMG_IDS_JS);
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && !!id) : [];
}

/** Insert Image of `image` at the file's aspect; with it in, validate shows no new errors; one undo takes it out. */
async function insertImage(b: Building, ctx: SelfTestContext, at: Hold, image: string, baseline: readonly string[], log: string[]): Promise<boolean> {
  const file = join(b.copy, image);
  if (!existsSync(file)) { ctx.log(`build: no ${image} in the talk, Insert Image of it skipped`); return true; }
  const natural = pngSize(file);
  if (!ctx.check(!!natural, `build: ${image} is a PNG whose size can be read`) || !natural) return false;
  await goToHold(b.app, at.index);
  const was = b.sel, had = new Set(await imgIds(b));
  const landed = async () => {
    // insertComposed selects the new image; an <img> id new on the canvas is only a logged fallback.
    const selected = (await waitFor(5, () => !!b.sel && b.sel !== was)) ? b.sel : undefined;
    const fresh = (await imgIds(b)).filter((id) => !had.has(id));
    const isPicked = !!selected && fresh.includes(selected), id = isPicked ? selected : fresh.length === 1 ? fresh[0] : undefined;
    const box = id ? boxOf(await b.html(id)) : undefined;
    const aspect = box ? box.w / box.h / (natural.w / natural.h) : NaN;
    // Known A8.7 issue: the selection sometimes stays empty (selectAfterReload's pending id used up by an earlier boot).
    if (!isPicked) ctx.log(`build: Insert Image of ${image} left #${b.sel ?? 'none'} selected, not the new image; found it as the one new <img> #${id ?? 'none'}`);
    ctx.check(Math.abs(aspect - 1) <= ASPECT_SLACK, `build: the image #${id ?? 'none'} is ${box ? `${box.w}x${box.h}` : 'unsized'}, at ${image}'s ${natural.w}x${natural.h} aspect`);
    const now = await b.errors(), added = now ? newErrors(baseline, now) : [];
    log.push(`image ${image}: #${id ?? 'none'} (selected ${isPicked}) ${box ? `${box.w}x${box.h}` : 'unsized'}, new errors: ${added.join('; ') || 'none'}`);
    ctx.check(!!now && added.length === 0, `build: validate shows no new errors with ${image} in (${now ? added.join('; ') || 'none new' : 'talk.build did not answer'})`);
    return !!box;
  };
  return oneStep(b, ctx, `Insert Image of ${image}`, 'Insert image', () => choosing(file, () => b.app.dispatch({ type: 'build.insertImage' })), landed, true);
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
