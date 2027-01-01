// The Animation pane's edits (Direct Building B6.2): anim.add, anim.remove, anim.move and anim.set
// run the app-core edit transforms on the beat's builds, then apply one titled setBuilds edit
// through app.editing, so each is one undo step. Refused while the film plays or presenting.
import {
  addStep, moveStep, removeStep, replacePreset, setParams, setStart, setTiming, type Builds,
} from '@sage/app-core/animation-model';
import type { EditOp } from '@sage/app-core/edit-protocol';
import type { CommandOf } from '../../shared/commands.ts';
import type { App } from '../app.ts';

type SetCommand = CommandOf<'anim.set'>;

/** A computed change: the beat's new builds, the undo title and the step whose element to reselect. */
interface BuildsEdit { title: string; builds: unknown[]; sel: unknown }

class RefusedError extends Error {}

export function installAnimationEdits(app: App): void {
  const run = serialized();
  const edit = (ref: string, change: (builds: Builds) => BuildsEdit) => run(() => editBuilds(app, ref, change));
  app.commands
    .on('anim.add', (m) => edit(m.ref, (b) => {
      const { ref: _r, type: _t, index, ...step } = m;
      return { title: 'Add Animation', builds: addStep(b, step, index), sel: m.sel };
    }))
    .on('anim.remove', (m) => edit(m.ref, (b) => ({ title: 'Remove Animation', builds: removeStep(b, m.index), sel: stepSel(b, m.index) })))
    .on('anim.move', (m) => edit(m.ref, (b) => ({ title: 'Reorder Animations', builds: moveStep(b, m.from, m.to), sel: stepSel(b, m.from) })))
    .on('anim.set', (m) => edit(m.ref, (b) => ({ title: 'Effect Options', builds: setStep(b, m), sel: stepSel(b, m.index) })));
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
  const withPreset = m.preset === undefined ? [...builds] : replacePreset(builds, m.index, m.preset);
  const withStart = m.start === undefined ? withPreset : setStart(withPreset, m.index, m.start);
  const timing = { ...(m.t === undefined ? {} : { t: m.t }), ...(m.dur === undefined ? {} : { dur: m.dur }) };
  const timed = Object.keys(timing).length > 0 ? setTiming(withStart, m.index, timing) : withStart;
  return m.params === undefined ? timed : setParams(timed, m.index, m.params);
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
}

async function editBuilds(app: App, ref: string, change: (builds: Builds) => BuildsEdit): Promise<void> {
  let next: BuildsEdit;
  try {
    checkEditable(app);
    next = change(beatBuilds(app, ref));
  } catch (e) {
    if (!(e instanceof RefusedError || e instanceof RangeError)) throw e;
    app.store.patch('animations', { status: e.message });
    return;
  }
  app.store.patch('animations', { status: null });
  const builds = next.builds.length > 0 ? next.builds : null;
  const op = { op: 'batch', args: { title: next.title, ops: [{ op: 'setBuilds', args: { ref, builds } }] } } as EditOp;
  if (await app.editing.apply(op)) await reselect(app, next.sel);
}

/** The edit reloads the canvas: the step's element is selected so the reload restores it. */
async function reselect(app: App, sel: unknown): Promise<void> {
  const id = typeof sel === 'string' && /^#[^\s>.,:[]+$/.test(sel) ? sel.slice(1) : undefined;
  if (id && app.store.state.editing.selection?.id !== id) await app.editing.selectObject(id);
}
