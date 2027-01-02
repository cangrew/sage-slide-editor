// The Animation pane's edits (Direct Building B6.2): anim.add, anim.remove, anim.move and anim.set
// run the app-core edit transforms on the beat's builds, then apply one titled setBuilds edit
// through app.editing, so each is one undo step. Refused while the film plays, presenting or
// while another edit is still queued (its result is not in the spine yet).
import {
  addStep, copyAnimations, moveStep, removeStep, replacePreset, setParams, setStart, setTiming, type Builds,
  type CopyAnimationsResult, type JsRow,
} from '@sage/app-core/animation-model';
import { cueToStep, type BuildStep } from '@sage/app-core/cues-model';
import { cues } from '@sage/app-core/cues-protocol';
import { jsonEqual } from '@sage/app-core/json';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { describeEditError } from '@sage/app-core/fonts';
import type { CommandOf } from '../../shared/commands.ts';
import { selectedIds } from '../../shared/state.ts';
import type { App } from '../app.ts';

type SetCommand = CommandOf<'anim.set'>;

/** A computed change: the beat's new builds, the undo title and the step whose element to reselect. */
interface BuildsEdit { title: string; builds: unknown[]; sel: unknown }

class RefusedError extends Error {}

export function installAnimationEdits(app: App): void {
  const run = serialized();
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
  installPainter(app, run, status);
}

// Animation Painter (B6.11): armed on the selected element, it paints the next selection.

function installPainter(app: App, run: (task: () => Promise<void>) => Promise<void>, status: RefusalStatus): void {
  const { store } = app;
  let lastKey = selectedIds(store.state.editing).join(' ');
  app.commands
    .on('anim.paintArm', (m) => {
      const source = store.state.editing.selection?.id;
      if (!source || !PLAIN_ID.test(source)) { status.refuse('Select a named element to copy its animations.'); return; }
      store.patch('animations', { painter: { source, sticky: m.sticky ?? false } });
    })
    .on('anim.paintCancel', () => store.patch('animations', { painter: null }));
  // Escape is read in main: on the canvas the overlay would take it (and select the parent).
  app.watchKeys((input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape' || !store.state.animations.painter) return false;
    store.patch('animations', { painter: null });
    return true;
  });
  store.subscribe((s) => {
    const ids = selectedIds(s.editing);
    const key = ids.join(' ');
    if (key === lastKey) return;
    lastKey = key;
    const painter = s.animations.painter;
    const targets = ids.filter((id) => id !== painter?.source);
    if (!painter || targets.length === 0) return; // painting onto the source alone does nothing
    // A one-shot Painter is used up only by a paint that passes its checks: a refusal keeps it armed.
    const disarm = () => { if (!painter.sticky) store.patch('animations', { painter: null }); };
    run(() => paint(app, status, painter.source, targets, disarm)).catch((e) => status.refuse(describeEditError(e)));
  });
}

const PLAIN_ID = /^[A-Za-z_][\w-]*$/;

async function paint(app: App, status: RefusalStatus, source: string, targets: string[], disarm: () => void): Promise<void> {
  let op: EditOp | null;
  let skipped: JsRow[];
  const unnamed = targets.filter((id) => !PLAIN_ID.test(id));
  try {
    checkEditable(app);
    const spine = app.editing.currentSpine;
    const client = app.sidecar.current?.client;
    if (!spine || !client) throw new RefusedError('The talk is not ready to paint animations.');
    const named = targets.filter((id) => PLAIN_ID.test(id));
    if (named.length === 0) throw new RefusedError(unnamedStatus(unnamed));
    const painted = withJsSteps(app, copyAnimations(spine, await cues(client), source, named), source, [...new Set(named)]);
    // The sidecar rejects a setBuilds with an invalid step in it, and with it the whole batch.
    painted.edits.forEach((e) => requireValidSteps(e.builds));
    const ops = painted.edits.map((e) => ({ op: 'setBuilds', args: { ref: e.beat, builds: e.builds.length > 0 ? e.builds : null } }));
    op = ops.length > 0 ? { op: 'batch', args: { title: 'Animation Painter', ops } } as EditOp : null;
    skipped = painted.skipped;
  } catch (e) {
    status.refuse(e instanceof RefusedError || e instanceof RangeError ? e.message : describeEditError(e));
    return;
  }
  disarm();
  const notes = [...(skipped.length > 0 ? [skippedStatus(skipped, source)] : []), ...(unnamed.length > 0 ? [unnamedStatus(unnamed)] : [])];
  if (notes.length > 0) status.refuse(notes.join(' '));
  else status.accepted();
  if (op) await app.editing.apply(op);
}

type BeatEdit = CopyAnimationsResult['edits'][number];

/**
 * Adds each literal JS entrance or exit of the source to every target's builds as a build step
 * (B6.12, through E6.1's cueToStep). The source's cue stays: the Painter copies, it never moves.
 * The rows with no step form (locked, options a build cannot carry, or a call whose selector is
 * not exactly the source, which may already animate the targets) come back as skipped.
 */
function withJsSteps(app: App, copied: CopyAnimationsResult, source: string, targets: readonly string[]): { edits: BeatEdit[]; skipped: JsRow[] } {
  const converted = copied.jsRows.map((row) => ({ row, step: row.editable && ownSel(row, source) ? jsStep(row) : null }));
  const edits = converted.reduce((acc, { row, step }) =>
    (step ? addSteps(acc, row.beat, beatBuilds(app, row.beat), targets.map((id) => ({ ...step, sel: `#${id}` }))) : acc), copied.edits);
  return { edits, skipped: converted.flatMap(({ row, step }) => (step ? [] : [row])) };
}

/** The call names the source alone (B6.11 copies build steps on the same exact-sel rule). */
const ownSel = (row: JsRow, source: string) => row.cue.key?.sel === `#${source}`;

function jsStep(row: JsRow): BuildStep | null {
  const { key, range, lock, t, dur, opts } = row.cue;
  return key && range ? cueToStep({ key, start: range[0], lock, t, dur, opts }) : null;
}

/** Appends steps to the beat's builds (the painted ones when an edit has them), skipping any it already has. */
function addSteps(edits: readonly BeatEdit[], beat: string, current: Builds, steps: readonly BuildStep[]): BeatEdit[] {
  const prior = edits.find((e) => e.beat === beat);
  const builds = prior?.builds ?? [...current];
  const fresh = steps.filter((s) => !builds.some((b) => jsonEqual(b, s)));
  if (fresh.length === 0) return [...edits];
  const edit = { beat, builds: [...builds, ...fresh] };
  return prior ? edits.map((e) => (e === prior ? edit : e)) : [...edits, edit];
}

const unnamedStatus = (ids: readonly string[]) => `Give ${ids.map((id) => `"${id}"`).join(', ')} a plain id to paint ${ids.length === 1 ? 'it' : 'them'}.`;

const LOCK_REASONS: Readonly<Record<string, string>> = {
  loop: 'in a loop', conditional: 'in a condition', helper: 'in a helper', absolute: 'at an absolute time',
  computed: 'computed values', unparsed: 'not parsed',
};

/** The JS rows the Painter could not copy as build steps, each with why. */
function skippedStatus(rows: readonly JsRow[], source: string): string {
  const reason = (r: JsRow) => (r.lock ? LOCK_REASONS[r.lock] ?? r.lock : ownSel(r, source) ? 'JS source' : 'shared selector');
  const why = (r: JsRow) => `${r.label} on ${r.beat} (${reason(r)})`;
  return `${rows.length} JS animation${rows.length === 1 ? '' : 's'} not copied: ${rows.map(why).join('; ')}.`;
}

/** Runs tasks one after another, so each edit reads the builds the previous one wrote. */
function serialized(): (task: () => Promise<void>) => Promise<void> {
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
