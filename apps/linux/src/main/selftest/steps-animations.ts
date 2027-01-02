// Self-test: the animation library on a temp copy of the talk (Direct Building B10.1). talkc
// validates the copy; Fly In on #d4c-out at tools.d4c, set to start after the beat's motion, grows
// the beat's lastEnd by its 0.6 s and leaves the element at opacity 1 by the hold; a Pulse
// preview ends with the element's own style back; Spin on #tc-d4c, rotated 15deg inline, starts
// at 15deg in the film (A3.9); a built-in saved to the preset library (a temp dir under selftest.sh) is applied, which copies it
// into talk.json; the copy validates after with no new diagnostics; undoing every edit
// restores the sources' hash. The library part runs only in a scratch SAGE_PRESET_LIBRARY.
// B10.3: the Animation Painter paints #need1's build step and a literal JS entrance onto #need2 and
// #need3 in one undo step, and Create with Claude... in the gallery pins the preset context and
// the category's draft in the Claude pane, with no model call.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { EditArgs, EditOp } from '@sage/app-core/edit-protocol';
import { presetService } from '@sage/app-core/preset-protocol';
import { setupCheck } from '@sage/app-core/setup-protocol';
import type { App } from '../app.ts';
import { claudeOf } from '../claude/install.ts';
import { clickTab, pageEval } from '../claude/selftest-helpers.ts';
import { OVERLAY_ON_JS } from './page-scripts.ts';
import { sleep, waitFor, type FeatureSteps, type SelfTestContext } from './runner.ts';
import { booted, canvasCall, goToHold, shot, sources, tempCopy } from './steps-canvas.ts';

const REF = 'tools.d4c';
const FLY_DUR = 0.6;
const SPIN_DUR = 1;
const INLINE_ROTATE = 15;
const EPS = 0.02;
/** How far into Fly In the fade is sampled, and the most opacity it may have there. */
const FADE_AT = 1e-3;
const FADE_MAX = 0.05;
/** Fly In, its start, the inline rotate, Spin, the library preset. */
const EDITS = 5;
const LAYOUT_JS = 'return Talk.layout.beats.find((b) => b.id === ref)';
const STYLE_AT_JS = 'T.seek(t); const s = getComputedStyle(document.getElementById(id)); return { opacity: +s.opacity, rotate: s.rotate };';
/** The peak scale of the element's running scale animations (the preview's), or 1 for none. */
const PULSE_JS = 'return Math.max(1, ...document.getElementById(id).getAnimations().filter((a) => a.playState !== "finished")'
  + '.flatMap((a) => a.effect.getKeyframes()).map((k) => parseFloat(k.scale)).filter((n) => n > 0))';
const STYLE_JS = 'const s = getComputedStyle(document.getElementById(id)); return [s.opacity, s.scale, s.rotate, s.translate, s.transform].join(" ");';

const PAINT_REF = 'dfb.needs';
const PAINT_SOURCE = 'need1';
const PAINT_TARGETS = ['need2', 'need3'];
/** A beat with only literal JS (dfb.needs has a loop and a helper, which keep a JS step from converting).
 *  It is in another scene on purpose: every dfb beat with literal JS is blocked (dfb.title by its
 *  helper, dfb.sources by the shared selector), and selectors resolve document-wide. */
const JS_REF = 'phone.navigation';
const JS_FILE = 'beats/phone.js';
/** The source's own JS entrance call, which the paint must leave in place. */
const SOURCE_CUE = new RegExp(String.raw`B\.in\(\s*['"]#${PAINT_SOURCE}['"]`);
/** The literal JS entrance the Painter turns into build steps (B6.12). */
const JS_ENTRANCE: EditArgs<'insertCue'>['cue'] = { method: 'in', sel: `#${PAINT_SOURCE}`, t: 1, dur: 0.5 };
const CREATE_CARD_JS = `(() => { const b = document.querySelector('[data-id="animations.gallery.create-with-claude"]'); b?.click(); return !!b; })()`;
const CHIP_JS = `!!document.querySelector('.right-pane [data-testid="claude.context"]') && document.querySelector('.right-pane .tabs .on')?.textContent === 'Claude'`;
const EMPHASIS_DRAFT = 'Create an emphasis preset that ';

interface BeatLayout { start: number; lastEnd: number; at: number }

export const animationsSteps: FeatureSteps = {
  afterEdit: [['animations', async (app, ctx, source) => {
    if (!source || app.store.state.document.talk?.kind !== 'beatFormat') return;
    const { copy, remove } = tempCopy(source, 'animations');
    const log: string[] = [];
    const saved: string[] = [];
    try {
      await run(app, ctx, copy, log, saved);
    } finally {
      for (const path of saved) if (relative(app.dirs.presetLibrary, path).split('/')[0] !== '..') rmSync(path, { force: true });
      ctx.write('animations.txt', log.join('\n') + '\n');
      remove();
    }
  }]],
};

/** The steps; pushes each library file it saves onto saved as soon as it exists, for removal. */
async function run(app: App, ctx: SelfTestContext, copy: string, log: string[], saved: string[]): Promise<void> {
  await app.openPath(copy);
  const opened = await waitFor(60, () => booted(app) && app.store.state.document.talk?.root.endsWith('/talk') === true && !!app.editing.currentSpine);
  if (!ctx.check(opened, 'animations: temp copy opened')) return;
  const start = hash(copy);
  const clean = await validate(app, copy, log);
  ctx.check(!!clean, 'animations: talkc validate passes on the copy before the edits');
  const before = await layout(app);
  if (!ctx.check(!!before, `animations: the film lays out ${REF}`)) return;

  // Fly In on #d4c-out, after the beat's own motion.
  const added = await edit(app, { type: 'anim.add', ref: REF, sel: '#d4c-out', preset: 'fly-in' })
    && await edit(app, { type: 'anim.set', ref: REF, index: 0, start: 'after' });
  const grown = await layout(app);
  log.push(`lastEnd ${before!.lastEnd} -> ${grown?.lastEnd ?? '-'}`);
  ctx.check(added && !!grown && Math.abs(grown.lastEnd - (before!.lastEnd + FLY_DUR)) < EPS,
    `animations: Fly In after the motion grew ${REF}'s lastEnd by ${FLY_DUR} s (${before!.lastEnd} -> ${grown?.lastEnd ?? '-'}; ${status(app)})`);
  const early = await styleAt(app, 'd4c-out', before!.start + before!.lastEnd + FADE_AT);
  const held = await styleAt(app, 'd4c-out', before!.at);
  ctx.check(early.opacity < FADE_MAX && Math.abs(held.opacity - 1) < 1e-3,
    `animations: #d4c-out fades in with Fly In (opacity ${early.opacity} ${FADE_AT} s into it, ${held.opacity} at the hold)`);

  await pulsePreview(app, ctx);

  // Spin on #tc-d4c with an inline rotate, played by the film.
  const rotated = await edit(app, { op: 'setStyle', args: { id: 'tc-d4c', style: { rotate: INLINE_ROTATE } } } as EditOp)
    && await edit(app, { type: 'anim.add', ref: REF, sel: '#tc-d4c', preset: 'spin' });
  const spinAt = before!.start + before!.lastEnd + FLY_DUR;
  const first = await styleAt(app, 'tc-d4c', spinAt + 0.001);
  const mid = await styleAt(app, 'tc-d4c', spinAt + SPIN_DUR / 2);
  log.push(`spin: ${first.rotate} at its start, ${mid.rotate} halfway`);
  ctx.check(rotated && Math.abs(parseFloat(first.rotate) - INLINE_ROTATE) < 0.5 && Math.abs(parseFloat(mid.rotate) - (INLINE_ROTATE + 180)) < 0.5,
    `animations: Spin on #tc-d4c at rotate:${INLINE_ROTATE}deg starts from it (${first.rotate}, halfway ${mid.rotate})`);
  await goToHold(app, holdIndex(app));
  await shot(app, ctx, 'animations-canvas.png');

  await libraryStep(app, ctx, log, saved);
  const after = await validate(app, copy, log);
  const fresh = newDiagnostics(clean, after);
  ctx.check(!!clean && !!after && fresh.length === 0,
    `animations: talkc validate passes on the copy after the edits with no new diagnostics (${fresh.join(', ') || 'none new'})`);

  const total = app.editing.edits.undoStack.length;
  for (let i = 0; i < total; i++) {
    const ready = app.canvas.filmHost!.readyCount;
    if (!(await app.editing.edits.undo())) break;
    await waitFor(30, () => app.canvas.filmHost!.readyCount > ready && !app.editing.edits.state.busy);
  }
  const end = hash(copy);
  log.push(`hash ${start} -> ${end}, ${total} undos`);
  ctx.check(total === EDITS && end === start, `animations: undoing all ${total} edits restored the sources' hash (${end === start ? 'equal' : 'differs'})`);

  await paintStep(app, ctx, copy, log, clean);
  await createWithClaudeStep(app, ctx);
}

/** Paints #need1's pulse step (dfb.needs) and literal JS entrance (JS_REF) onto #need2 and #need3 (B6.11, B6.12); one undo restores the hash. */
async function paintStep(app: App, ctx: SelfTestContext, copy: string, log: string[], clean: string[] | undefined): Promise<void> {
  const setUp = await edit(app, { op: 'insertCue', args: { ref: JS_REF, cue: JS_ENTRANCE } } as EditOp)
    && await edit(app, { type: 'anim.add', ref: PAINT_REF, sel: `#${PAINT_SOURCE}`, preset: 'pulse' });
  if (!ctx.check(setUp, `animations: #${PAINT_SOURCE} has a pulse step on ${PAINT_REF} and a literal JS entrance on ${JS_REF}`)) return;
  await goToHold(app, holdIndex(app, PAINT_REF));
  const selected = await select(app, PAINT_SOURCE);
  await app.dispatch({ type: 'anim.paintArm' });
  const armed = selected && app.store.state.animations.painter?.source === PAINT_SOURCE;
  const start = hash(copy), depth = app.editing.edits.undoStack.length;
  const painted = armed && await edit(app, { type: 'canvas.selectMany', ids: PAINT_TARGETS });
  const builds = (ref: string) => (app.editing.currentSpine?.locate(ref)?.beat.builds ?? []) as Record<string, unknown>[];
  log.push(`paint: ${JSON.stringify(builds(PAINT_REF))} ${JSON.stringify(builds(JS_REF))} (${status(app)})`);
  const has = (ref: string, id: string, f: (s: Record<string, unknown>) => boolean) => builds(ref).some((s) => s.sel === `#${id}` && f(s));
  const copied = PAINT_TARGETS.every((id) => has(PAINT_REF, id, (s) => s.preset === 'pulse')
    && has(JS_REF, id, (s) => s.effect === JS_ENTRANCE.method && s.t === JS_ENTRANCE.t && s.dur === JS_ENTRANCE.dur));
  const kept = has(PAINT_REF, PAINT_SOURCE, (s) => s.preset === 'pulse') && SOURCE_CUE.test(readFileSync(join(copy, JS_FILE), 'utf8'));
  ctx.check(painted && copied && kept && app.editing.edits.undoStack.length === depth + 1,
    `animations: the Painter copied #${PAINT_SOURCE}'s pulse step and JS entrance onto ${PAINT_TARGETS.map((id) => `#${id}`).join(' and ')} as build steps in one undo step, ${kept ? 'keeping' : 'losing'} the source's own (${status(app)})`);
  const after = await validate(app, copy, log);
  const fresh = newDiagnostics(clean, after);
  ctx.check(!!after && fresh.length === 0, `animations: talkc validate passes on the painted copy with no new diagnostics (${fresh.join(', ') || 'none new'})`);
  const ready = app.canvas.filmHost!.readyCount;
  const undone = !!(await app.editing.edits.undo())
    && await waitFor(30, () => app.canvas.filmHost!.readyCount > ready && !app.editing.edits.state.busy);
  ctx.check(undone && hash(copy) === start, `animations: one undo of the paint restored the sources' hash (${hash(copy) === start ? 'equal' : 'differs'})`);
}

/** Create with Claude... on the Emphasis tab pins the preset context and the category's draft; nothing is sent. */
async function createWithClaudeStep(app: App, ctx: SelfTestContext): Promise<void> {
  const claude = claudeOf(app);
  if (!ctx.check(!!claude, 'animations: the Claude pane runs')) return;
  const chat = claude!.chat;
  let sends = 0;
  chat.commands = { send: async () => { sends += 1; }, interrupt: async () => {}, reset: async () => {} };
  try {
    const selected = await select(app, PAINT_SOURCE);
    await app.dispatch({ type: 'animations.show', gallery: true });
    const shown = await waitFor(5, () => pageEval<boolean>(app, `!!document.querySelector('.preset-gallery')`));
    const chose = selected && shown && await clickTab(app, '.preset-gallery', 'Emphasis') && await pageEval<boolean>(app, CREATE_CARD_JS);
    const asked = await waitFor(5, () => chat.state.draft === EMPHASIS_DRAFT && chat.state.contextPinned);
    const chip = await waitFor(5, () => pageEval<boolean>(app, CHIP_JS));
    const c = chat.state.context;
    ctx.check(chose && asked && chip && c?.topic === 'preset' && c.selection.join() === PAINT_SOURCE && c.beat === PAINT_REF
      && sends === 0 && chat.state.phase === 'idle',
    `animations: Create with Claude... pinned the preset chip (${c?.topic ?? '-'}, ${c?.selection.join() ?? '-'}, ${c?.beat ?? '-'}) and drafted "${chat.state.draft}" with no model call (${sends} sends)`);
  } finally {
    chat.commands = claude!.liveCommands;
    chat.setDraft('');
    chat.removeContext();
    await clickTab(app, '.right-pane', 'Inspector');
  }
}

/** Selects #id on the canvas, once its overlay is on. */
async function select(app: App, id: string): Promise<boolean> {
  await waitFor(10, async () => (await canvasCall(app, OVERLAY_ON_JS)) === true);
  await app.editing.selectObject(id);
  return app.store.state.editing.selection?.id === id;
}

/** A Pulse preview at the hold plays and then leaves #d4c-out with its own style. */
async function pulsePreview(app: App, ctx: SelfTestContext): Promise<void> {
  await goToHold(app, holdIndex(app));
  await waitFor(10, async () => (await canvasCall(app, OVERLAY_ON_JS)) === true);
  const style = () => canvasCall(app, STYLE_JS, { id: 'd4c-out' });
  const own = await style();
  await app.dispatch({ type: 'anim.preview', target: 'd4c-out', preset: 'pulse', scope: 'builtin' });
  const played = await waitFor(5, () => app.store.state.animations.previewing?.presetId === 'pulse');
  // A hidden self-test window may draw no frames, so the swell is read from the element's own
  // animations (the preview's calls reached it) rather than from its computed scale.
  const peak = async () => Number(await canvasCall(app, PULSE_JS, { id: 'd4c-out' }));
  let swell = 1;
  const ended = await waitFor(5, async () => {
    if (app.store.state.animations.previewing === null) return true;
    swell = Math.max(swell, await peak());
    return false;
  });
  await sleep(100);
  const after = await style();
  const left = await peak();
  ctx.check(played && swell > 1 && ended && left === 1 && after === own,
    `animations: a Pulse preview animated #d4c-out (peak scale ${swell}, ${left === 1 ? 'none' : 'some'} left) and restored its style (${String(own)} -> ${String(after)}; ${status(app)})`);
}

/** Saves the built-in Pulse to the library, then applies the library copy, which talk.json gains. */
async function libraryStep(app: App, ctx: SelfTestContext, log: string[], saved: string[]): Promise<void> {
  const client = app.sidecar.current?.client;
  if (!ctx.check(!!client, 'animations: the sidecar runs')) return;
  const scratch = process.env['SAGE_PRESET_LIBRARY'];
  if (!ctx.check(!!scratch && scratch === app.dirs.presetLibrary,
    `animations: the preset library is a scratch dir the harness set (SAGE_PRESET_LIBRARY ${scratch ?? 'unset'})`)) return;
  const library = async () => (await presetService(client!).listPresets()).presets.filter((p) => p.scope === 'library');
  const known = new Set((await library()).map((p) => p.id));
  await app.dispatch({ type: 'preset.saveToLibrary', id: 'pulse', scope: 'builtin' });
  const entry = (await library()).find((p) => !known.has(p.id));
  if (entry?.path) saved.push(entry.path);
  log.push(`library: ${entry?.id ?? '-'} at ${entry?.path ?? '-'} (${status(app)})`);
  if (!ctx.check(!!entry?.path, `animations: Pulse saved to the library (${status(app)})`)) return;
  const applied = await edit(app, { type: 'anim.add', ref: REF, sel: '#tc-d4c', preset: entry!.id, scope: 'library' });
  const spine = app.editing.currentSpine;
  const step = spine?.locate(REF)?.beat.builds?.at(-1) as { preset?: unknown } | undefined;
  ctx.check(applied && step?.preset !== undefined && Object.hasOwn(spine!.presets, String(step.preset)),
    `animations: applying library ${entry!.id} copied it into talk.json as ${String(step?.preset)} (${status(app)})`);
}

/** Dispatches a command (or applies an op) and waits for its edit and the canvas reload. */
async function edit(app: App, what: Parameters<App['dispatch']>[0] | EditOp): Promise<boolean> {
  const film = app.canvas.filmHost!, ready = film.readyCount, applied = app.editing.edits.state.applied;
  if ('type' in what) await app.dispatch(what);
  else await app.editing.apply(what);
  const ok = await waitFor(30, () => app.editing.edits.state.applied > applied && film.readyCount > ready && !app.editing.edits.state.busy && !app.editing.spineStale);
  await waitFor(10, async () => (await canvasCall(app, OVERLAY_ON_JS)) === true);
  return ok && app.editing.edits.lastError === undefined;
}

const layout = async (app: App) => (await canvasCall(app, LAYOUT_JS, { ref: REF })) as BeatLayout | undefined;
const styleAt = async (app: App, id: string, t: number) => (await canvasCall(app, STYLE_AT_JS, { id, t })) as { opacity: number; rotate: string };
const holdIndex = (app: App, ref = REF) => app.store.state.document.holds.find((h) => h.beat === ref)?.index ?? 1;
const status = (app: App) => app.store.state.animations.status ?? 'no status';

function hash(root: string): string {
  const h = createHash('sha256');
  for (const [name, bytes] of [...sources(root)].sort(([a], [b]) => (a < b ? -1 : 1))) h.update(`${name}\0`).update(bytes);
  return h.digest('hex').slice(0, 16);
}

/** The diagnostic keys that occur more often in after than in clean (a multiset difference). */
function newDiagnostics(clean: readonly string[] | undefined, after: readonly string[] | undefined): string[] {
  const count = (keys: readonly string[] | undefined, key: string) => keys?.filter((k) => k === key).length ?? 0;
  return [...new Set(after)].filter((key) => count(after, key) > count(clean, key));
}

/** `talkc validate --json` on dir, with the talkc the sidecar reports: each diagnostic as
 *  severity:code@beat (or @file) when it exits 0 (no errors), else undefined. Lines are left
 *  out, since edits shift them. */
async function validate(app: App, dir: string, log: string[]): Promise<string[] | undefined> {
  const client = app.sidecar.current?.client;
  if (!client) return undefined;
  const r = await setupCheck(client, false);
  const argv = ['validate', dir, '--json'];
  const [cmd, args] = r.mode === 'development' ? [r.nodePath, [r.talkc, ...argv]] : [r.talkc, argv];
  return new Promise((done) => execFile(cmd, args, (e, out, err) => {
    const codes = diagnosticCodes(out);
    log.push(`validate: ${e ? `exit ${e.code ?? '?'}` : 'ok'} [${codes?.join(', ') ?? 'unreadable output'}]${err ? ` ${err.trim()}` : ''}`);
    done(e ? undefined : codes);
  }));
}

function diagnosticCodes(json: string): string[] | undefined {
  try {
    const { diagnostics } = JSON.parse(json) as { diagnostics: { severity: string; code: string; beat?: string; file?: string }[] };
    return diagnostics.map((d) => `${d.severity}:${d.code}@${d.beat ?? d.file ?? '-'}`);
  } catch {
    return undefined;
  }
}
