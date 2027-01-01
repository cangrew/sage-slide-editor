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
}

export const PLAYING_STATUS = 'Pause the film to insert or change objects.';
export const NOT_EDITABLE_STATUS = 'Objects can be changed only on a paused, editable talk.';
export const LOCKED_TIMING_STATUS = "Claude's code animates this element, so ask Claude to change its timing.";
export const TIMING_TITLE = 'Timing';

export class BuildController {
  constructor(private readonly opts: BuildControllerOptions) {}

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

  /** Changes when and how an element appears and leaves: one setBuilds, or one batch over two beats. */
  async timing(args: TimingArgs): Promise<boolean> {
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
  const find = (of: Finder): At | undefined => {
    for (const ref of spine.refs) {
      const index = of(builds(ref), sel, known);
      if (index >= 0) return { ref, index };
    }
    return undefined;
  };
  const place = (side: TimingSide, of: Finder, effect: 'in' | 'out'): At => {
    const at = find(of);
    if (!at) {
      if (!side.beat) throw new Error(`${sel} has no ${effect === 'in' ? 'entrance' : 'exit'} yet: choose a beat.`);
      const before = builds(side.beat);
      out.set(side.beat, addStep(before, { sel, effect }));
      return { ref: side.beat, index: before.length };
    }
    if (!side.beat || side.beat === at.ref) return at;
    const moved = moveToBeat(builds(at.ref), builds(side.beat), at.index);
    out.set(at.ref, moved.from).set(side.beat, moved.to);
    return { ref: side.beat, index: moved.to.length - 1 };
  };
  const edit = (side: TimingSide, of: Finder, effect: 'in' | 'out'): void => {
    const at = place(side, of, effect);
    if (side.preset) out.set(at.ref, replacePreset(builds(at.ref), at.index, side.preset, side.params));
    if (side.t !== undefined || side.dur !== undefined) out.set(at.ref, setTiming(builds(at.ref), at.index, { t: side.t, dur: side.dur }));
  };
  if (args.appears) edit(args.appears, entranceOf, 'in');
  if (args.leaves === 'never') {
    for (const ref of spine.refs) if (exitOf(builds(ref), sel, known) >= 0) out.set(ref, removeExit(builds(ref), sel, known));
  } else if (args.leaves) edit(args.leaves, exitOf, 'out');
  return out;
}
