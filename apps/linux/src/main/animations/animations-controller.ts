// The Animation pane's edits (Direct Building B6.2, B6.3): anim.add, anim.remove, anim.move, anim.set
// and anim.moveToBeat run the app-core edit transforms on the beats' builds, then apply one titled
// batch through app.editing, so each is one undo step. Adding a library preset copies it into
// talk.json first, in the same batch. Refused while the film plays, presenting or while another
// edit is still queued (its result is not in the spine yet).
import {
  addStep, moveStep, moveToBeat, removeStep, replacePreset, setParams, setStart, setTiming, type Builds,
} from '@sage/app-core/animation-model';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { describeEditError } from '@sage/app-core/fonts';
import { presetService, type LoweredCall, type Preset } from '@sage/app-core/preset-protocol';
import type { Hold } from '@sage/app-core/talk-folder';
import type { CommandOf } from '../../shared/commands.ts';
import type { App } from '../app.ts';

type SetCommand = CommandOf<'anim.set'>;
type PreviewCommand = CommandOf<'anim.preview'>;

/** A hover waits this long before it expands and plays, so sweeping the gallery plays only the last card. */
export const PREVIEW_DEBOUNCE_MS = 150;
/** Play from row starts this long before the row, so the frame before it shows first. */
export const PLAY_FROM_LEAD_S = 0.2;

interface BeatWrite { ref: string; builds: unknown[] }
interface PresetWrite { id: string; preset: Record<string, unknown> }
/** A computed change: the beats' new builds, talk presets to write first, the undo title and the step whose element to reselect. */
interface BuildsEdit { title: string; writes: readonly BeatWrite[]; presets?: readonly PresetWrite[]; sel: unknown }
type Change = (read: (ref: string) => Builds) => BuildsEdit | Promise<BuildsEdit>;
/** A change to one beat's builds. */
interface BeatEdit { title: string; builds: unknown[]; sel: unknown }

class RefusedError extends Error {}

/** The queue edits and playback share, so a play runs after the edits dispatched before it. */
export type TaskQueue = (task: () => Promise<void>) => Promise<void>;

export function installAnimationEdits(app: App, run: TaskQueue = queueFor(app)): void {
  const status = refusalStatus(app);
  const edit = (change: Change) => run(() => editBuilds(app, status, change));
  const onBeat = (ref: string, change: (builds: Builds) => BeatEdit) => edit((read) => {
    const { builds, ...rest } = change(read(ref));
    return { ...rest, writes: [{ ref, builds }] };
  });
  // The sidecar rejects a setBuilds with an invalid step in it: only removing one still works.
  const valid = (change: (builds: Builds) => BeatEdit) => (b: Builds) => change(requireValidSteps(b));
  app.commands
    .on('anim.add', (m) => edit(async (read) => {
      const { ref, type: _t, index, scope, ...step } = m;
      const copy = scope === 'library' && m.preset !== undefined ? await talkCopy(app, m.preset, 'library') : undefined;
      const added = copy ? { ...step, preset: copy.id } : step;
      const builds = addStep(requireValidSteps(read(ref)), added, index);
      return { title: 'Add Animation', presets: copy?.write ? [copy.write] : [], writes: [{ ref, builds }], sel: m.sel };
    }))
    .on('anim.remove', (m) => onBeat(m.ref, (b) => ({ title: 'Remove Animation', builds: removeStep(b, m.index), sel: stepSel(b, m.index) })))
    .on('anim.move', (m) => onBeat(m.ref, valid((b) => ({ title: 'Reorder Animations', builds: moveStep(b, m.from, m.to), sel: stepSel(b, m.from) }))))
    .on('anim.set', (m) => onBeat(m.ref, valid((b) => ({ title: 'Effect Options', builds: setStep(b, m), sel: stepSel(b, m.index) }))))
    .on('anim.moveToBeat', (m) => edit((read) => {
      if (m.to === m.ref) throw new RefusedError(`The step is already on ${m.ref}.`);
      const from = read(m.ref);
      const moved = moveToBeat(from, read(m.to), m.index);
      // The step arrives last, unchanged; toIndex then places it within the target beat.
      const to = m.toIndex === undefined ? moved.to : moveStep(moved.to, moved.to.length - 1, m.toIndex);
      const writes = [{ ref: m.ref, builds: moved.from }, { ref: m.to, builds: to }];
      return { title: 'Move Animation to Beat', writes, sel: stepSel(from, m.index) };
    }));
}

/**
 * preset.copyToTalk (B6.9): copies a preset into talk.json as one undo step, in the anim edits'
 * queue and with their refusals. Its status line, or null when the edit was not applied.
 */
export function copyToTalk(app: App, id: string, scope: 'builtin' | 'library'): Promise<string | null> {
  return queueFor(app)(async () => {
    checkEditable(app);
    const copy = await talkCopy(app, id, scope);
    checkEditable(app); // the film may start while the sidecar reads the preset
    if (!copy.write) return `The talk already has ${id} as ${copy.id}.`;
    const op = { op: 'batch', args: { title: 'Copy Preset to Talk', ops: [{ op: 'setPreset', args: copy.write }] } } as EditOp;
    return (await app.editing.apply(op)) ? `Copied ${id} into the talk as ${copy.id}.` : null;
  });
}

/**
 * The talk copy of library or built-in preset id: under id when free, else id-2, id-3 and on. An id a
 * built-in has is not free (the copy would shadow it); a talk preset equal to the copy is reused.
 */
async function talkCopy(app: App, id: string, scope: 'builtin' | 'library'): Promise<{ id: string; write?: PresetWrite }> {
  const client = app.sidecar.current?.client;
  if (!client) throw new RefusedError('The sidecar is not running.');
  const service = presetService(client);
  let doc: Preset;
  let builtins: Set<string>;
  try {
    // The built-ins come from the sidecar now, not the catalog slice, which is empty while it loads.
    const [got, listed] = await Promise.all([service.getPreset({ id, scope }), service.listPresets()]);
    doc = got.doc;
    // A built-in's own id is taken even when the list leaves it out.
    builtins = new Set([...listed.presets.filter((p) => p.scope === 'builtin').map((p) => p.id), ...(scope === 'builtin' ? [id] : [])]);
  } catch (e) {
    throw new RefusedError(`Could not read the ${scope === 'library' ? 'library' : 'built-in'} preset ${id}: ${describeEditError(e)}`);
  }
  const talk = app.editing.currentSpine?.presets ?? {};
  if (id.length > MAX_PRESET_ID) throw new RefusedError(`The preset id ${id} is longer than ${MAX_PRESET_ID} characters.`);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? id : renamed(id, n);
    const copy = { ...doc, id: candidate };
    const held = Object.hasOwn(talk, candidate) ? talk[candidate] : undefined;
    if (held !== undefined && canonical(held) === canonical(copy)) return { id: candidate };
    if (held === undefined && !builtins.has(candidate)) return { id: candidate, write: { id: candidate, preset: copy } };
  }
}

/** Core's cap on a preset id (edit-spine MAX_ID). */
const MAX_PRESET_ID = 64;

/** id-n, with id shortened so the result stays within MAX_PRESET_ID and a valid slug. */
function renamed(id: string, n: number): string {
  const suffix = `-${n}`;
  return `${id.slice(0, MAX_PRESET_ID - suffix.length).replace(/-+$/, '')}${suffix}`;
}

/** JSON with object keys sorted, so equal content compares equal whatever its key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => (v !== null && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : v));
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
export function installAnimationPlayback(app: App, run: TaskQueue = queueFor(app)): void {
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

type Queue = <T>(task: () => Promise<T>) => Promise<T>;
const queues = new WeakMap<App, Queue>();

/** The app's one edit queue, shared by the anim edits and copyToTalk. */
function queueFor(app: App): Queue {
  const queue = queues.get(app) ?? serialized();
  queues.set(app, queue);
  return queue;
}

/** Runs tasks one after another, so each edit reads the builds the previous one wrote. */
function serialized(): Queue {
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

async function editBuilds(app: App, status: RefusalStatus, change: Change): Promise<void> {
  let next: BuildsEdit;
  let writes: BeatWrite[];
  try {
    checkEditable(app);
    next = await change((ref) => beatBuilds(app, ref));
    checkEditable(app); // the change may await the sidecar, and the film may start meanwhile
    writes = next.writes.filter((w) => JSON.stringify(w.builds) !== JSON.stringify(beatBuilds(app, w.ref)));
  } catch (e) {
    if (!(e instanceof RefusedError || e instanceof RangeError)) throw e;
    status.refuse(e.message);
    return;
  }
  status.accepted();
  const presets = next.presets ?? [];
  if (writes.length === 0 && presets.length === 0) return; // nothing changes: no empty undo step
  const ops = [
    ...presets.map((args) => ({ op: 'setPreset', args })),
    ...writes.map((w) => ({ op: 'setBuilds', args: { ref: w.ref, builds: w.builds.length > 0 ? w.builds : null } })),
  ];
  const op = { op: 'batch', args: { title: next.title, ops } } as EditOp;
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
