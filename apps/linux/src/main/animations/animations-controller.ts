// The Animation pane's edits (Direct Building B6.2): anim.add, anim.remove, anim.move and anim.set
// run the app-core edit transforms on the beat's builds, then apply one titled setBuilds edit
// through app.editing, so each is one undo step. Refused while the film plays, presenting or
// while another edit is still queued (its result is not in the spine yet).
import {
  addStep, moveStep, removeStep, replacePreset, setParams, setStart, setTiming, type Builds,
} from '@sage/app-core/animation-model';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { describeEditError } from '@sage/app-core/fonts';
import { presetService, type LoweredCall } from '@sage/app-core/preset-protocol';
import type { Hold } from '@sage/app-core/talk-folder';
import type { CommandOf } from '../../shared/commands.ts';
import type { App } from '../app.ts';

type SetCommand = CommandOf<'anim.set'>;
type PreviewCommand = CommandOf<'anim.preview'>;

/** A hover waits this long before it expands and plays, so sweeping the gallery plays only the last card. */
export const PREVIEW_DEBOUNCE_MS = 150;
/** Play from row starts this long before the row, so the frame before it shows first. */
export const PLAY_FROM_LEAD_S = 0.2;

/** A computed change: the beat's new builds, the undo title and the step whose element to reselect. */
interface BuildsEdit { title: string; builds: unknown[]; sel: unknown }

class RefusedError extends Error {}

/** The queue edits and playback share, so a play runs after the edits dispatched before it. */
export type TaskQueue = (task: () => Promise<void>) => Promise<void>;

export function installAnimationEdits(app: App, run: TaskQueue = serialized()): void {
  const status = refusalStatus(app);
  const edit = (ref: string, change: (builds: Builds) => BuildsEdit) => run(() => editBuilds(app, status, ref, change));
  // The sidecar rejects a setBuilds with an invalid step in it: only removing one still works.
  const valid = (change: (builds: Builds) => BuildsEdit) => (b: Builds) => change(requireValidSteps(b));
  app.commands
    .on('anim.add', (m) => edit(m.ref, valid((b) => {
      const { ref: _r, type: _t, index, ...step } = m;
      return { title: 'Add Animation', builds: addStep(b, step, index), sel: m.sel };
    })))
    .on('anim.remove', (m) => edit(m.ref, (b) => ({ title: 'Remove Animation', builds: removeStep(b, m.index), sel: stepSel(b, m.index) })))
    .on('anim.move', (m) => edit(m.ref, valid((b) => ({ title: 'Reorder Animations', builds: moveStep(b, m.from, m.to), sel: stepSel(b, m.from) }))))
    .on('anim.set', (m) => edit(m.ref, valid((b) => ({ title: 'Effect Options', builds: setStep(b, m), sel: stepSel(b, m.index) }))));
}

/**
 * anim.preview (B7.3): after the debounce, presets.expand, then the canvas plays the calls.
 * Each preview or stop supersedes the one before, even while its expand is in flight: a
 * superseded expand writes nothing, and a preview that cannot play ends the one still running.
 */
export function installAnimationPreview(app: App): void {
  const status = refusalStatus(app);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  const cancel = (): number => { clearTimeout(timer); timer = undefined; return ++generation; };
  app.commands
    .on('anim.preview', (m) => {
      const gen = cancel();
      timer = setTimeout(() => { void playPreview(app, status, m, () => gen === generation); }, PREVIEW_DEBOUNCE_MS);
    })
    .on('anim.previewStop', async () => {
      cancel();
      await endPreview(app);
    });
}

async function playPreview(app: App, status: RefusalStatus, m: PreviewCommand, isCurrent: () => boolean): Promise<void> {
  const bridge = app.canvas.overlay;
  const client = app.sidecar.current?.client;
  // A hover while playing or presenting, or with no sidecar, plays nothing.
  if (!bridge || !client || !app.editing.editable) return endPreview(app);
  const result = await expandForPreview(client, m);
  if (!isCurrent()) return;
  if (!app.editing.editable) return endPreview(app); // playback began during the expand
  if (typeof result === 'string') {
    status.refuse(result);
    return endPreview(app);
  }
  status.accepted();
  const previewing = { target: m.target, presetId: m.preset };
  app.editing.expectPreview(previewing); // the canvas's 'playing' sets it too, whatever the IPC order
  const started = await bridge.preview(m.target, result, m.loop ?? false);
  if (!isCurrent()) return;
  if (!started) status.refuse(`${m.preset} cannot be previewed on this element`);
  app.store.patch('animations', { previewing: started ? previewing : null });
}

async function endPreview(app: App): Promise<void> {
  app.store.patch('animations', { previewing: null });
  await app.canvas.overlay?.stopPreview();
}

/** The preset's lowered calls, or the reason it cannot be previewed. */
async function expandForPreview(
  client: Parameters<typeof presetService>[0], m: PreviewCommand,
): Promise<readonly LoweredCall[] | string> {
  const { preset: id, scope, params, dur } = m;
  try {
    const r = await presetService(client).expandPreset({ id, scope, params, dur });
    return r.calls ?? `${id} cannot be previewed: ${r.problems.join('; ')}`;
  } catch (e) {
    return `${id} cannot be previewed: ${describeEditError(e)}`;
  }
}

/** A beat's span in the film: it starts at the previous hold (0 for the first beat) and stops at its own. */
interface BeatSpan { start: number; hold: number }

function beatSpan(holds: readonly Hold[], ref: string): BeatSpan | undefined {
  const sorted = [...holds].sort((a, b) => a.at - b.at);
  const i = sorted.findIndex((h) => h.beat === ref);
  if (i < 0) return undefined;
  return { start: sorted[i - 1]?.at ?? 0, hold: sorted[i]!.at };
}

/** Where a play starts, or the refusal a command shows when its span is empty. */
type PlayStart = (span: BeatSpan) => { start: number; empty: string };

/**
 * anim.playBeat and anim.playFrom (B7.4): both play through the canvas film and stop at the
 * beat's hold. playBeat starts at the previous hold; playFrom starts PLAY_FROM_LEAD_S before the
 * row's beat-relative start. Nothing plays while presenting. A play reads its span in the edits'
 * queue, so it sees the holds the edits before it wrote (they come from the edit reply), then
 * waits for the reloaded film outside the queue, so a film that never boots blocks no edit.
 */
export function installAnimationPlayback(app: App, run: TaskQueue = serialized()): void {
  const status = refusalStatus(app);
  const play = async (ref: string, from: PlayStart): Promise<void> => {
    let range: { start: number; hold: number } | undefined;
    await run(async () => { range = playRange(app, status, ref, from); });
    const host = app.canvas.filmHost;
    if (!range || !host) return;
    if (!(await host.waitUntilReady())) return status.refuse('The film is not ready to play.');
    if (app.canvas.suspended || app.canvas.filmHost !== host) return; // presenting began, or the film was replaced
    status.accepted();
    await app.commands.dispatch({ type: 'anim.previewStop' }); // supersedes a pending preview too
    host.playRange(range.start, range.hold);
  };
  app.commands
    .on('anim.playBeat', (m) => play(m.ref, (s) => ({ start: s.start, empty: `${m.ref} has no time to play before its hold.` })))
    .on('anim.playFrom', (m) => play(m.ref, (s) => ({
      start: s.start + m.start - PLAY_FROM_LEAD_S, empty: `This row starts after the hold of ${m.ref}, so nothing plays.`,
    })));
}

/** The range a play covers, or undefined after refusing (or while presenting, silently). */
function playRange(app: App, status: RefusalStatus, ref: string, from: PlayStart): { start: number; hold: number } | undefined {
  if (!app.canvas.filmHost || app.canvas.suspended) return undefined;
  const span = beatSpan(app.store.state.document.holds, ref);
  if (!span) { status.refuse(`There is no beat ${ref} in the film.`); return undefined; }
  const { start, empty } = from(span);
  const clamped = Math.max(0, start);
  if (clamped >= span.hold) { status.refuse(empty); return undefined; }
  return { start: clamped, hold: span.hold };
}

/** Runs tasks one after another, so each edit reads the builds the previous one wrote. */
export function serialized(): TaskQueue {
  let tail: Promise<void> = Promise.resolve();
  return (task) => {
    const next = tail.then(task);
    tail = next.catch(() => {}); // the caller sees the failure; the chain goes on
    return next;
  };
}

/** Applies each field of anim.set in turn: preset, start, timing, then params. */
function setStep(builds: Builds, m: SetCommand): unknown[] {
  if (m.index >= builds.length) throw new RangeError(`no build step at index ${m.index}`); // even with no fields
  const withPreset = m.preset === undefined ? [...builds] : replacePreset(builds, m.index, m.preset);
  const withStart = m.start === undefined ? withPreset : setStart(withPreset, m.index, m.start);
  const timing = { ...(m.t === undefined ? {} : { t: m.t }), ...(m.dur === undefined ? {} : { dur: m.dur }) };
  const timed = Object.keys(timing).length > 0 ? setTiming(withStart, m.index, timing) : withStart;
  return m.params === undefined ? timed : setParams(timed, m.index, m.params);
}

function requireValidSteps(builds: Builds): Builds {
  const isStep = (s: unknown) => !!s && typeof s === 'object' && !Array.isArray(s) && typeof (s as { sel?: unknown }).sel === 'string';
  if (!builds.every(isStep)) throw new RefusedError('Remove the invalid step first.');
  return builds;
}

const stepSel = (builds: Builds, index: number): unknown => (builds[index] as { sel?: unknown } | undefined)?.sel;

/** The beat's builds as talk.json has them, or a refusal the status line shows. */
function beatBuilds(app: App, ref: string): Builds {
  const beat = app.editing.currentSpine?.locate(ref)?.beat;
  if (!beat) throw new RefusedError(`There is no beat ${ref}.`);
  if (beat.malformedBuilds !== undefined) throw new RefusedError(`The builds of ${ref} are not a list; fix talk.json first.`);
  return beat.builds ?? [];
}

function checkEditable(app: App): void {
  if (app.store.state.playback.playing) throw new RefusedError('Pause the film to change animations.');
  if (!app.editing.editable) throw new RefusedError('Animations cannot be changed right now.');
  // Claude or a terminal rewrote talk.json: builds from the old spine would drop their change.
  if (app.editing.spineStale) throw new RefusedError('The talk changed; wait for it to reload.');
  // A queued undo or edit would change the builds this edit is computed from: it would undo it.
  if (app.store.state.editing.busy) throw new RefusedError('Wait for the last edit to finish.');
}

/** The status line as this controller uses it: an accepted edit clears only its own refusal. */
interface RefusalStatus { refuse(message: string): void; accepted(): void }

function refusalStatus(app: App): RefusalStatus {
  let last: string | null = null;
  return {
    refuse: (message) => { last = message; app.store.patch('animations', { status: message }); },
    accepted: () => {
      if (last !== null && app.store.state.animations.status === last) app.store.patch('animations', { status: null });
      last = null;
    },
  };
}

async function editBuilds(app: App, status: RefusalStatus, ref: string, change: (builds: Builds) => BuildsEdit): Promise<void> {
  let current: Builds;
  let next: BuildsEdit;
  try {
    checkEditable(app);
    current = beatBuilds(app, ref);
    next = change(current);
  } catch (e) {
    if (!(e instanceof RefusedError || e instanceof RangeError)) throw e;
    status.refuse(e.message);
    return;
  }
  status.accepted();
  if (JSON.stringify(next.builds) === JSON.stringify(current)) return; // nothing changes: no empty undo step
  const builds = next.builds.length > 0 ? next.builds : null;
  const op = { op: 'batch', args: { title: next.title, ops: [{ op: 'setBuilds', args: { ref, builds } }] } } as EditOp;
  // The edit reloads the canvas, maybe before apply resolves: the reload selects the step's element.
  const id = elementId(next.sel);
  if (id) app.editing.selectOnReload(id);
  // Only a successful build reloads the canvas: otherwise cancel, or a later reload selects a stale element.
  const r = await app.editing.apply(op);
  if (id && !r?.ok) app.editing.selectOnReload(undefined);
}

/** The element id of a plain `#id` selector, or undefined for anything else. */
function elementId(sel: unknown): string | undefined {
  return typeof sel === 'string' && /^#[^\s>.,:[]+$/.test(sel) ? sel.slice(1) : undefined;
}
