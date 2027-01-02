// Self-test: the animation library on a temp copy of the talk (Direct Building B10.1). talkc
// validates the copy; Fly In on #d4c-out at tools.d4c, set to start after the beat's motion, grows
// the beat's lastEnd by its 0.6 s and leaves the element at opacity 1 by the hold; a Pulse
// preview ends with the element's own style back; Spin on #tc-d4c, rotated 15deg inline, starts
// at 15deg in the film (A3.9); a built-in saved to the preset library (a temp dir under selftest.sh) is applied, which copies it
// into talk.json; the copy validates after with no new diagnostic codes; undoing every edit
// restores the sources' hash. The library part runs only in a scratch SAGE_PRESET_LIBRARY. Then
// Claude's talk_preset_save handler runs as one scripted turn (B10.2): its preset shows as New from
// Claude with the Claude badge and made 'claude' in talk.json, and Revert removes it byte for byte.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { ClaudeNotification } from '@sage/app-core/claude-protocol';
import { edit as talkEdit, revert as talkRevert, type EditOp, type EditResult } from '@sage/app-core/edit-protocol';
import { presetService } from '@sage/app-core/preset-protocol';
import { setupCheck } from '@sage/app-core/setup-protocol';
import { SidecarLocator } from '@sage/app-core/sidecar-locator';
import type { App } from '../app.ts';
import { claudeOf } from '../claude/install.ts';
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
/** The preset Claude saves, the built-in it starts from, and its scripted turn. */
const CLAUDE_PRESET = 'selftest-claude-swing';
const CLAUDE_BASE = 'fly-in';
const CLAUDE_TURN = 902;
/** The longest talk_preset_save's child (tsx compiling the sidecar's tools first) may run. */
const PRESET_SAVE_TIMEOUT_MS = 120_000;
/** talk_preset_save's handler given only what it reads (talk.json) and an edit answered over stdio. */
const PRESET_SAVE_JS = String.raw`
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { talkTools } from './src/claude/tools.ts';
const [talkJson, preset] = [process.argv[1], JSON.parse(process.argv[2])];
const answers = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const say = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const unused = () => { throw new Error('talk_preset_save does not use this'); };
const edit = async (op) => {
  say({ edit: op });
  const a = JSON.parse((await answers.next()).value);
  if (a.error) throw new Error(a.error);
  return a.result;
};
const ctx = { talkRoot: '', layout: unused, build: unused, materials: unused, frames: {}, app: { state: unused, goto: unused },
  spine: async () => JSON.parse(readFileSync(talkJson, 'utf8')), edit };
say({ reply: await talkTools(ctx).find((t) => t.name === 'talk_preset_save').handler({ preset }) });
process.exit(0);`;
const STYLE_JS = 'const s = getComputedStyle(document.getElementById(id)); return [s.opacity, s.scale, s.rotate, s.translate, s.transform].join(" ");';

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
  const fresh = after?.filter((c) => !clean?.includes(c)) ?? [];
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
  await claudePresetStep(app, ctx, copy, log);
}

/**
 * talk_preset_save's own handler writes a preset to talk.json (its edit sent through talk.edit),
 * reported as a Claude turn; a catalog reload (a turn end does one) flags it, and the turn's
 * Revert must leave talk.json exactly as it was before the save.
 */
async function claudePresetStep(app: App, ctx: SelfTestContext, copy: string, log: string[]): Promise<void> {
  const client = app.sidecar.current?.client;
  const claude = claudeOf(app);
  if (!ctx.check(!!client && !!claude, 'animations: a sidecar and a Claude pane for talk_preset_save') || !client || !claude) return;
  const file = join(copy, 'talk.json');
  const bytes = () => readFileSync(file);
  const before = bytes();
  const { doc } = await presetService(client).getPreset({ id: CLAUDE_BASE, scope: 'builtin' });
  const { reply, writes } = await presetSave(app, file, { ...doc, id: CLAUDE_PRESET, name: 'Self-test Swing' }, (op) => talkEdit(client, op), log);
  log.push(`claude preset: ${reply}`);
  const stored = (JSON.parse(bytes().toString('utf8')) as { presets?: Record<string, { made?: unknown }> }).presets?.[CLAUDE_PRESET];
  const written = writes[0];
  if (!ctx.check(writes.length === 1 && stored?.made === 'claude',
    `animations: talk_preset_save put ${CLAUDE_PRESET} in talk.json made ${String(stored?.made)} (${reply})`) || !written) {
    await undoWrites(client, writes, log);
    return;
  }

  claude.notification(ClaudeNotification.turn, { turn: CLAUDE_TURN, files: written.changed, beats: [], elements: [], inverse: written.inverse });
  await app.dispatch({ type: 'animations.reload' });
  const shown = () => app.store.state.animations.catalog.find((c) => c.id === CLAUDE_PRESET && c.scope === 'talk');
  const turn = () => app.store.state.claude.lastTurn?.status ?? '-';
  const flagged = await waitFor(10, () => app.store.state.animations.newFromClaude.includes(CLAUDE_PRESET));
  ctx.check(flagged && shown()?.made === 'claude' && turn() === 'review',
    `animations: ${CLAUDE_PRESET} shows as New from Claude with the Claude badge (made ${String(shown()?.made)}, turn ${turn()})`);

  await app.dispatch({ type: 'claude.turnRevert', turn: CLAUDE_TURN });
  await app.dispatch({ type: 'animations.reload' });
  const gone = await waitFor(10, () => !shown() && !app.store.state.animations.newFromClaude.includes(CLAUDE_PRESET));
  const same = bytes().equals(before);
  log.push(`claude preset revert: talk.json ${same ? 'equal' : 'differs'}, turn ${turn()}`);
  ctx.check(same && gone && turn() === 'reverted',
    `animations: Revert on Claude's turn removed ${CLAUDE_PRESET} byte for byte (talk.json ${same ? 'equal' : 'differs'}, ${gone ? 'gone' : 'still listed'})`);
  await waitFor(30, () => !app.editing.edits.state.busy);
}

/**
 * Runs the sidecar's talk_preset_save handler (its module imports @sage/core, which the app does
 * not bundle) in the checkout's node: each edit it makes arrives as a line, is applied with apply
 * and its result written back; the last line is the tool's reply.
 */
async function presetSave(app: App, talkJson: string, preset: unknown, apply: (op: EditOp) => Promise<EditResult>, log: string[]): Promise<{ reply: string; writes: EditResult[] }> {
  const repo = SidecarLocator.repoRoot(app.locator), node = SidecarLocator.node(app.locator);
  if (!repo || !node) return { reply: 'no checkout or node to run the handler in', writes: [] };
  const child = spawn(node, ['--import', 'tsx', '--input-type=module', '-e', PRESET_SAVE_JS, talkJson, JSON.stringify(preset)],
    { cwd: join(repo, 'packages/sidecar'), stdio: ['pipe', 'pipe', 'inherit'], signal: AbortSignal.timeout(PRESET_SAVE_TIMEOUT_MS) });
  const exited = new Promise<string>((done) => {
    child.once('error', (e) => done(String(e)));
    child.once('close', (code, signal) => done(`exit ${signal ?? code}`));
  });
  child.stdin.on('error', (e) => log.push(`claude preset: handler stdin ${String(e)}`));
  const writes: EditResult[] = [];
  let reply: string | undefined;
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const msg = parseLine(line);
      if (!msg) { log.push(`claude preset: skipped handler output ${line.slice(0, 200)}`); continue; }
      if (msg.reply) reply = `${msg.reply.isError ? 'error: ' : ''}${msg.reply.content.map((c) => c.text).join(' ').replace(/\s+/g, ' ')}`;
      if (!msg.edit) continue;
      const answer = await apply(msg.edit).then((result) => { writes.push(result); return { result }; }, (e: unknown) => ({ error: String(e) }));
      child.stdin.write(`${JSON.stringify(answer)}\n`);
    }
  } finally {
    child.stdin.end();
    child.kill();
  }
  return { reply: reply ?? `the handler gave no reply (${await exited})`, writes };
}

type HandlerLine = { edit?: EditOp; reply?: { content: { text: string }[]; isError?: boolean } };

/** One line of the handler's stdout as a message, or undefined for anything else it printed. */
function parseLine(line: string): HandlerLine | undefined {
  try {
    const msg: unknown = JSON.parse(line);
    return msg !== null && typeof msg === 'object' ? msg as HandlerLine : undefined;
  } catch {
    return undefined;
  }
}

/** Reverts the handler's writes, newest first, so a failed check leaves the copy as it was. */
async function undoWrites(client: Parameters<typeof talkRevert>[0], writes: EditResult[], log: string[]): Promise<void> {
  for (const w of [...writes].reverse()) {
    await talkRevert(client, w.inverse).catch((e: unknown) => log.push(`claude preset: reverting a write failed: ${String(e)}`));
  }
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
const holdIndex = (app: App) => app.store.state.document.holds.find((h) => h.beat === REF)?.index ?? 1;
const status = (app: App) => app.store.state.animations.status ?? 'no status';

function hash(root: string): string {
  const h = createHash('sha256');
  for (const [name, bytes] of [...sources(root)].sort(([a], [b]) => (a < b ? -1 : 1))) h.update(`${name}\0`).update(bytes);
  return h.digest('hex').slice(0, 16);
}

/** `talkc validate --json` on dir, with the talkc the sidecar reports: each diagnostic's
 *  severity and code when it exits 0 (no errors), else undefined. */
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
    const { diagnostics } = JSON.parse(json) as { diagnostics: { severity: string; code: string }[] };
    return diagnostics.map((d) => `${d.severity}:${d.code}`);
  } catch {
    return undefined;
  }
}
