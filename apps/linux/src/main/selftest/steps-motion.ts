// Self-test: the motion round trip on a temp copy (Direct Building E5b). Retime the #c5-eye
// entrance of tools.rr through the edit.apply command, check talk.cues moved its start by the
// same amount, undo and check beats/tools.js is byte-identical (sha256). Then setCue on a helper
// row is refused with cue-locked, and setCue with a stale text guard with cue-stale.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { retime } from '@sage/app-core/cues-model';
import type { Cue } from '@sage/app-core/cues-protocol';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { SidecarError } from '@sage/app-core/sidecar-client';
import type { App } from '../app.ts';
import { waitFor, type FeatureSteps, type SelfTestContext } from './runner.ts';
import { booted, tempCopy } from './steps-canvas.ts';

const BEAT = 'tools.rr', TARGET = '#c5-eye', FILE = 'beats/tools.js', SHIFT = 0.5;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

export const motionSteps: FeatureSteps = {
  afterEdit: [['motion', async (app, ctx, source) => {
    if (!source || app.store.state.document.talk?.kind !== 'beatFormat') return;
    const { copy, remove } = tempCopy(source, 'motion');
    const log: string[] = [];
    try {
      await run(app, ctx, copy, log);
    } finally {
      ctx.write('motion.txt', log.join('\n') + '\n');
      remove();
    }
  }]],
};

const rows = (app: App) => app.store.state.motion.cues.filter((c) => c.beat === BEAT && c.origin === 'js');
const eyeRow = (app: App) => rows(app).find((c) => c.sel === TARGET);

/** The sidecar's EditError code for a refused op, or 'accepted' when it went through. */
async function refusal(app: App, op: EditOp): Promise<string> {
  const service = app.editing.edits.service;
  if (!service) return 'no edit service';
  try {
    await service.edit(op);
    return 'accepted';
  } catch (e) {
    const data = e instanceof SidecarError ? e.rpcError?.data : undefined;
    const code = data && typeof data === 'object' && !Array.isArray(data) ? data.code : undefined;
    return typeof code === 'string' ? code : `error ${e instanceof Error ? e.message : String(e)}`;
  }
}

async function run(app: App, ctx: SelfTestContext, copy: string, log: string[]): Promise<void> {
  await app.openPath(copy);
  const opened = await waitFor(60, () => booted(app) && app.store.state.document.talk?.root.endsWith('/talk') === true && !!app.editing.edits.service);
  if (!ctx.check(opened, 'motion: temp copy opened with an edit service')) return;
  const motion = () => app.store.state.motion;
  await waitFor(30, () => !!eyeRow(app) || motion().cues.length > 0 || motion().error !== null);
  if (!eyeRow(app) && rows(app).length === 0) {
    ctx.log(`motion: skipped, the talk has no JS rows for ${BEAT} (${motion().error ?? `${motion().cues.length} cues`})`);
    return;
  }
  if (!ctx.check(!!eyeRow(app), `motion: ${BEAT} has a ${TARGET} row in talk.cues`)) return;
  const path = join(copy, FILE), before = sha256(path);
  const eye = eyeRow(app)!;
  if (!ctx.check(eye.t !== null && eye.start !== null && eye.lock === null, `motion: ${TARGET} is an editable literal row (t ${eye.t}, start ${eye.start}, lock ${eye.lock ?? 'none'})`)) return;
  log.push(`row: t ${eye.t}, start ${eye.start}, ${FILE} ${before}`);

  // 1. Retime through the command path; the rebuild refreshes talk.cues.
  const gen = app.store.state.motion.generation, applied = app.editing.edits.state.applied;
  await app.dispatch({ type: 'edit.apply', op: retime(eye, eye.t! + SHIFT) });
  const moved = await waitFor(30, () => app.editing.edits.state.applied > applied && app.store.state.motion.generation > gen && !!eyeRow(app) && eyeRow(app)!.start !== eye.start);
  const after = eyeRow(app);
  ctx.check(moved && near(after?.t ?? NaN, eye.t! + SHIFT) && near(after?.start ?? NaN, eye.start! + SHIFT),
    `motion: retiming ${TARGET} by ${SHIFT} s moved its talk.cues start ${eye.start} -> ${after?.start ?? '?'} (${app.editing.edits.lastError ?? 'ok'})`);
  ctx.check(app.editing.edits.undoTitle === 'Undo Retime Animation', `motion: Edit > ${app.editing.edits.undoTitle}`);
  log.push(`retime: start ${eye.start} -> ${after?.start ?? '?'}, ${FILE} ${sha256(path)}`);

  // 2. Undo restores tools.js byte for byte.
  const undone = await app.editing.edits.undo();
  const restored = await waitFor(30, () => !app.editing.edits.state.busy && sha256(path) === before);
  ctx.check(!!undone && restored, `motion: undo restored ${FILE} byte for byte (sha256 ${sha256(path)})`);
  log.push(`undo: ${FILE} ${sha256(path)}`);
  const back = await waitFor(30, () => eyeRow(app)?.start === eye.start && eyeRow(app)?.t === eye.t);
  if (!ctx.check(back, `motion: undo moved the talk.cues start of ${TARGET} back to ${eye.start} (now ${eyeRow(app)?.start ?? '?'})`)) return;

  // 3. Refusals: a helper row is locked, a stale text guard is stale.
  const helper = rows(app).find((c: Cue) => c.lock === 'helper' && c.key !== undefined);
  if (ctx.check(!!helper, `motion: ${BEAT} has a helper row (${helper?.method ?? 'none'})`)) {
    const code = await refusal(app, { op: 'setCue', args: { ref: BEAT, key: helper!.key!, set: { t: 1 } } });
    ctx.check(code === 'cue-locked', `motion: setCue on the helper row ${helper!.method} was refused with ${code}`);
    log.push(`helper: ${code}`);
  }
  const fresh = eyeRow(app)!;
  const stale = { ...fresh.key!, text: `${fresh.key!.text} ` };
  const code = await refusal(app, { op: 'setCue', args: { ref: BEAT, key: stale, set: { t: 1 } } });
  ctx.check(code === 'cue-stale', `motion: setCue with a stale text guard was refused with ${code}`);
  ctx.check(sha256(path) === before, `motion: the refused edits left ${FILE} unchanged`);
  log.push(`stale: ${code}`);
}
