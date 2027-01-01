// Direct building (insert, delete, duplicate, arrange, images, the object clipboard, timing). Every
// action first checks that the canvas is editable now. Timing edits the beat builds through the
// step model's transforms; the other actions arrive in later steps, so for now each one only
// answers whether it would have run.
import {
  addStep, entranceOf, exitOf, moveToBeat, removeExit, replacePreset, setTiming, type Builds, type KnownPresets,
} from '@sage/app-core/animation-model';
import type { EditArgs, EditOp, EditResult, LeafEditOp } from '@sage/app-core/edit-protocol';
import type { SpineSnapshot } from '@sage/app-core/inspector';
import type { AppState } from '../../shared/state.ts';
import type { ArrangeDirection, InsertKind, TimingArgs, TimingSide } from '../../shared/commands/build.ts';
// A namespace import, so it sits beside a named ElementResult import of the same module.
import type * as BuildProtocol from '@sage/app-core/build-protocol';
import { SidecarError } from '@sage/app-core/sidecar-client';
import { ErrorCode } from '@sage/app-core/sidecar-protocol';
import type { Store } from '../state/store.ts';

export interface BuildControllerOptions {
  store: Store<AppState>;
  /** The canvas takes edits now (an editable talk, paused, not suspended). */
  editable: () => boolean;
  /** The talk's spine now, or undefined when none is open. */
  spine: () => SpineSnapshot | undefined;
  /** Performs one undoable edit; undefined when it failed. */
  apply: (op: EditOp) => Promise<EditResult | undefined>;
  /** The resolved preset catalog, so entrance and exit presets are recognised. */
  known?: () => KnownPresets;
  /** Claude's JS animates this element (A9.5), so its Timing is read-only. */
  timingLocked?: (id: string) => boolean;
  /** talk.element on the open talk's sidecar (rejects when there is none). */
  element?: (id: string) => Promise<BuildProtocol.ElementResult>;
  /** Where an unexpected talk.element failure is reported. */
  log?: (text: string) => void;
}

/** The answers that only mean there is no element to read: no sidecar, no talk, not editable. */
const NO_ELEMENT_CODES: ReadonlySet<number> = new Set([ErrorCode.editFailed, ErrorCode.noTalkOpen, ErrorCode.notATalk, ErrorCode.unsupportedForKind]);
const isNoElement = (e: unknown): boolean =>
  e instanceof SidecarError && (e.detail.kind === 'notRunning' || NO_ELEMENT_CODES.has(e.rpcError?.code ?? 0));

export const PLAYING_STATUS = 'Pause the film to insert or change objects.';
export const NOT_EDITABLE_STATUS = 'Objects can be changed only on a paused, editable talk.';
export const LOCKED_TIMING_STATUS = "Claude's code animates this element, so ask Claude to change its timing.";
export const TIMING_TITLE = 'Timing';

export class BuildController {
  /** Bumped by every element fetch: an answer for an older one is dropped. */
  private fetches = 0;

  constructor(private readonly opts: BuildControllerOptions) {}

  /**
   * Fetches talk.element into editing.element for each new selection, and again when the
   * document changes under the same one (an edit, undo, a rebuild, a reload); returns the unsubscribe.
   */
  watchSelection(): () => void {
    let last: string | null = null;
    let doc: AppState['document'] | null = null;
    return this.opts.store.subscribe((s) => {
      const id = s.editing.selection?.id ?? null;
      if (id === last && s.document === doc) return;
      const moved = id !== last;
      last = id;
      doc = s.document;
      void this.loadElement(id, !moved);
    });
  }

  /**
   * Reads `id` into editing.element, unless the selection moved on while it was asked. A refresh
   * keeps the old answer until the new one lands, so the sections do not blink on every edit.
   */
  async loadElement(id: string | null, refresh = false): Promise<void> {
    const fetch = ++this.fetches;
    if (!refresh) this.setElement(null);
    if (id === null || !this.opts.element) return;
    let result: BuildProtocol.ElementResult | null = null;
    let failure: unknown;
    try { result = await this.opts.element(id); } catch (e) { failure = e; }
    if (fetch !== this.fetches || this.opts.store.state.editing.selection?.id !== id) return;
    // An element the sidecar cannot read (an address without an id, no talk open) has no
    // element info: the sections that need it stay hidden. Only other failures are logged.
    if (failure !== undefined && !isNoElement(failure)) {
      this.opts.log?.(`build: talk.element ${id} failed: ${failure instanceof Error ? failure.message : String(failure)}`);
    }
    this.setElement(result);
  }

  private setElement(element: BuildProtocol.ElementResult | null): void {
    if (this.opts.store.state.editing.element !== element) this.opts.store.patch('editing', { element });
  }

  /** Whether a build action may run now; when not, the status line says why. */
  ready(): boolean {
    if (this.opts.store.state.playback.playing) return this.refuse(PLAYING_STATUS);
    if (!this.opts.editable()) return this.refuse(NOT_EDITABLE_STATUS);
    return true;
  }

  async insert(_kind: InsertKind): Promise<boolean> { return this.ready(); }
  async delete(): Promise<boolean> { return this.ready(); }
  async duplicate(): Promise<boolean> { return this.ready(); }
  async arrange(_to: ArrangeDirection): Promise<boolean> { return this.ready(); }
  async insertImage(): Promise<boolean> { return this.ready(); }
  async replaceImage(): Promise<boolean> { return this.ready(); }
  async cut(): Promise<boolean> { return this.ready(); }
  // Copying changes nothing, so the step that implements it may want a lighter gate
  // (a selection and not playing) than the editable check the mutating actions need.
  async copy(): Promise<boolean> { return this.ready(); }
  async paste(): Promise<boolean> { return this.ready(); }

  /**
   * Changes when and how an element appears and leaves: one setBuilds, or one batch over two beats.
   * Calls run one at a time, so each plans from the spine the previous one wrote (setBuilds
   * replaces a whole beat, so planning two from one spine would lose the first).
   */
  timing(args: TimingArgs): Promise<boolean> {
    const run = this.timingQueue.then(() => this.timingNow(args));
    this.timingQueue = run.catch(() => undefined);
    return run;
  }

  private timingQueue: Promise<unknown> = Promise.resolve();

  private async timingNow(args: TimingArgs): Promise<boolean> {
    if (!this.ready()) return false;
    if (this.opts.timingLocked?.(args.id)) return this.refuse(LOCKED_TIMING_STATUS);
    const spine = this.opts.spine();
    if (!spine) return this.refuse(NOT_EDITABLE_STATUS);
    let changed: Map<string, Builds>;
    try {
      changed = planTiming(spine, args, this.opts.known?.() ?? new Map());
    } catch (e) {
      return this.refuse(e instanceof Error ? e.message : String(e));
    }
    const ops: LeafEditOp[] = [...changed].map(([ref, builds]) => ({ op: 'setBuilds', args: { ref, builds: builds as EditArgs<'setBuilds'>['builds'] } }));
    const [only, ...more] = ops;
    if (!only) return true;
    const op: EditOp = more.length === 0 ? only : { op: 'batch', args: { title: TIMING_TITLE, ops } };
    return (await this.opts.apply(op)) !== undefined;
  }

  private refuse(status: string): false {
    this.opts.store.set('status', status);
    return false;
  }
}

type Finder = (builds: Builds, sel: string, known: KnownPresets) => number;
interface At { ref: string; index: number }
type Side = 'entrance' | 'exit';

/** A preset step of sel whose category the catalog does not know, so it may already be the wanted entrance or exit. */
const hasUnknownPreset = (builds: Builds, sel: string, known: KnownPresets): boolean => builds.some((s) => {
  const step = s as { sel?: unknown; preset?: unknown; effect?: unknown } | null;
  return step?.sel === sel && typeof step.preset === 'string' && step.effect === undefined && !known.has(step.preset);
});

/** A value (a malformed builds member) holding a step of sel anywhere inside it. */
const mentions = (v: unknown, sel: string): boolean => Array.isArray(v)
  ? v.some((x) => mentions(x, sel))
  : !!v && typeof v === 'object' && ((v as { sel?: unknown }).sel === sel || Object.values(v).some((x) => mentions(x, sel)));

/** The new builds of every beat that build.timing changes, in the order they first change. */
export function planTiming(spine: SpineSnapshot, args: TimingArgs, known: KnownPresets): Map<string, Builds> {
  const sel = `#${args.id}`;
  const out = new Map<string, Builds>();
  const builds = (ref: string): Builds => {
    const kept = out.get(ref);
    if (kept) return kept;
    const beat = spine.locate(ref)?.beat;
    if (!beat) throw new Error(`There is no beat ${ref}.`);
    if (beat.malformedBuilds !== undefined) throw new Error(`The builds of beat ${ref} are not a list; fix talk.json first.`);
    return beat.builds ?? [];
  };
  // Searching skips malformed beats, so one bad beat only refuses the edits that write to it.
  const readable = (): string[] => spine.refs.filter((ref) => out.has(ref) || spine.locate(ref)?.beat?.malformedBuilds === undefined);
  const find = (of: Finder): At | undefined => {
    for (const ref of readable()) {
      const index = of(builds(ref), sel, known);
      if (index >= 0) return { ref, index };
    }
    return undefined;
  };
  const place = (side: TimingSide, of: Finder, kind: Side): At => {
    const at = find(of);
    if (!at) {
      if (!side.beat) throw new Error(`${sel} has no ${kind} yet: choose a beat.`);
      if (unknownStep()) throw new Error(`${sel} has a preset step of an unknown kind; fix its ${kind} in talk.json first.`);
      const before = builds(side.beat);
      out.set(side.beat, addStep(before, { sel, effect: kind === 'entrance' ? 'in' : 'out' }));
      return { ref: side.beat, index: before.length };
    }
    if (!side.beat || side.beat === at.ref) return at;
    const moved = moveToBeat(builds(at.ref), builds(side.beat), at.index);
    out.set(at.ref, moved.from).set(side.beat, moved.to);
    return { ref: side.beat, index: moved.to.length - 1 };
  };
  const edit = (side: TimingSide, of: Finder, kind: Side): void => {
    // A preset of another kind (or none known) would leave a step that entranceOf and exitOf cannot find again.
    if (side.preset && known.get(side.preset) !== kind) throw new Error(`${side.preset} is not a known ${kind} preset.`);
    const at = place(side, of, kind);
    if (side.preset) out.set(at.ref, replacePreset(builds(at.ref), at.index, side.preset, side.params));
    if (side.t !== undefined || side.dur !== undefined) out.set(at.ref, setTiming(builds(at.ref), at.index, { t: side.t, dur: side.dur }));
  };
  const unknownStep = (): boolean => readable().some((ref) => hasUnknownPreset(builds(ref), sel, known));
  if (args.appears) edit(args.appears, entranceOf, 'entrance');
  if (args.leaves === 'never') {
    if (unknownStep()) throw new Error(`${sel} has a preset step of an unknown kind; fix its exit in talk.json first.`);
    const bad = spine.refs.find((ref) => mentions(spine.locate(ref)?.beat?.malformedBuilds, sel));
    if (bad) throw new Error(`The builds of beat ${bad} are not a list; fix talk.json first.`);
    for (const ref of readable()) if (exitOf(builds(ref), sel, known) >= 0) out.set(ref, removeExit(builds(ref), sel, known));
  } else if (args.leaves) edit(args.leaves, exitOf, 'exit');
  // Beats are in play order, so [beat, index] orders steps; an exit before the entrance hides the element early.
  const order = (of: Finder): number[] | undefined => { const at = find(of); return at && [spine.refs.indexOf(at.ref), at.index]; };
  const [inAt, outAt] = [order(entranceOf), order(exitOf)];
  if (inAt && outAt && (outAt[0]! - inAt[0]! || outAt[1]! - inAt[1]!) < 0) throw new Error(`${sel} would leave before it appears; choose a later beat for Leaves.`);
  return out;
}
