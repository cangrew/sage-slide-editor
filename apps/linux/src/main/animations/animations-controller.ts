// The Animation pane's edits (Direct Building B6.2): anim.add, anim.remove, anim.move and anim.set
// run the app-core edit transforms on the beat's builds, then apply one titled setBuilds edit
// through app.editing, so each is one undo step. Refused while the film plays, presenting or
// while another edit is still queued (its result is not in the spine yet).
import {
  addStep, moveStep, removeStep, replacePreset, setParams, setStart, setTiming, type Builds,
} from '@sage/app-core/animation-model';
import type { EditOp } from '@sage/app-core/edit-protocol';
import type { CommandOf } from '../../shared/commands.ts';
import type { App } from '../app.ts';
import type { CanvasBridge } from '../canvas/canvas-bridge.ts';

type SetCommand = CommandOf<'anim.set'>;

/** A computed change: the beat's new builds, the undo title and the step whose element to reselect. */
interface BuildsEdit { title: string; builds: unknown[]; sel: unknown }

class RefusedError extends Error {}

export function installAnimationEdits(app: App): void {
  const run = serialized();
  const status = refusalStatus(app);
  const taken = (ref: string, change: (builds: Builds) => BuildsEdit) => run(() => editBuilds(app, status, ref, change));
  const edit = async (ref: string, change: (builds: Builds) => BuildsEdit) => { await taken(ref, change); };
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
  // A motion path edited on the canvas: the step's params.points, as anim.set writes params.
  app.editing.onPath((m) => taken(m.ref, valid((b) => {
    if (stepSel(b, m.index) !== `#${m.id}`) throw new RefusedError('The motion path is out of date; select the step again.');
    return { title: 'Edit Motion Path', builds: setParams(b, m.index, { points: m.points }), sel: stepSel(b, m.index) };
  })));
  installPathOverlay(app);
}

interface StepRef { ref: string; index: number }

/** Shows the selected row's route on the canvas while it is a path step, and again after each reload. */
function installPathOverlay(app: App): void {
  let selected: StepRef | null = null;
  const show = (bridge: CanvasBridge | undefined): void => {
    const path = selected && pathOf(app, selected);
    if (!bridge) return;
    if (path && selected) void bridge.showPath(path.id, path.points, { ...selected, closed: path.closed });
    else bridge.hidePath();
  };
  app.commands.on('animations.selectStep', (m) => { selected = m.step; show(app.canvas.overlay); });
  app.editing.onOverlayEnabled((bridge) => { if (selected) show(bridge); });
}

/** The route of a path preset step on a plain #id, or undefined for any other step. */
function pathOf(app: App, { ref, index }: StepRef): { id: string; points: [number, number][]; closed: boolean } | undefined {
  const step = app.editing.currentSpine?.locate(ref)?.beat?.builds?.[index] as
    { sel?: unknown; preset?: unknown; params?: { points?: unknown }; return?: unknown } | undefined;
  const id = elementId(step?.sel);
  const points = step?.params?.points;
  const isPath = app.store.state.animations.catalog.some((c) => c.id === step?.preset && c.category === 'path');
  return id && isPath && Array.isArray(points) ? { id, points: points as [number, number][], closed: step?.return === true } : undefined;
}

/** Runs tasks one after another, so each edit reads the builds the previous one wrote. */
function serialized(): (task: () => Promise<boolean>) => Promise<boolean> {
  let tail: Promise<unknown> = Promise.resolve();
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

/** Resolves false when the edit is refused, true when it is applied or changes nothing. */
async function editBuilds(app: App, status: RefusalStatus, ref: string, change: (builds: Builds) => BuildsEdit): Promise<boolean> {
  let current: Builds;
  let next: BuildsEdit;
  try {
    checkEditable(app);
    current = beatBuilds(app, ref);
    next = change(current);
  } catch (e) {
    if (!(e instanceof RefusedError || e instanceof RangeError)) throw e;
    status.refuse(e.message);
    return false;
  }
  status.accepted();
  if (JSON.stringify(next.builds) === JSON.stringify(current)) return true; // nothing changes: no empty undo step
  const builds = next.builds.length > 0 ? next.builds : null;
  const op = { op: 'batch', args: { title: next.title, ops: [{ op: 'setBuilds', args: { ref, builds } }] } } as EditOp;
  // The edit reloads the canvas, maybe before apply resolves: the reload selects the step's element.
  const id = elementId(next.sel);
  if (id) app.editing.selectOnReload(id);
  // Only a successful build reloads the canvas: otherwise cancel, or a later reload selects a stale element.
  const r = await app.editing.apply(op);
  if (id && !r?.ok) app.editing.selectOnReload(undefined);
  return true; // a failed apply already reloads the canvas
}

/** The element id of a plain `#id` selector, or undefined for anything else. */
function elementId(sel: unknown): string | undefined {
  return typeof sel === 'string' && /^#[^\s>.,:[]+$/.test(sel) ? sel.slice(1) : undefined;
}
