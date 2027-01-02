// The motion slice (Direct Building E5a): keeps the open talk's talk.cues rows in AppState for
// the Timing locks, the Animation pane and Claude. Fetches on open, rebuild, failed or not
// (Claude's edits rebuild too), and sidecar restart; clears on close. Every fetch and close
// bumps a generation, and a reply for an older one is dropped. motion.toBuild and motion.toScript
// (E6.2) move a literal entrance or exit between the beat script and the builds as one batch.
import { buildToCueOp, cueToBuildOp } from '@sage/app-core/cues-model';
import { cues, type CuesResult } from '@sage/app-core/cues-protocol';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { INVALID_STEP, ROWS_STALE, asSteps, beatRows } from '../../shared/commands/motion.ts';
import type { CommandOf } from '../../shared/commands.ts';
import type { SidecarClient } from '@sage/app-core/sidecar-client';
import { initialMotion } from '../../shared/state/motion.ts';
import type { AppState } from '../../shared/state.ts';
import type { Store } from '../state/store.ts';
import type { TalkHooks } from '../talk/talk-controller.ts';
import type { App } from '../app.ts';
import { beatBuilds, checkEditable, editChain, refusalStatus } from '../animations/animations-controller.ts';

type CuesClient = Pick<SidecarClient, 'call'>;

export interface MotionControllerOptions {
  store: Store<AppState>;
  /** The open talk's sidecar client, if one is running. */
  client: () => CuesClient | undefined;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class MotionController implements TalkHooks {
  private generation = initialMotion.generation;

  constructor(private readonly opts: MotionControllerOptions) {}

  opened(): void { void this.refresh(); }
  rebuilt(): void { void this.refresh(); }
  // talk.cues reads the source from disk, so a broken build still gets fresh rows (or an unparsed lock).
  buildFailed(): void { void this.refresh(); }
  restarted(): void { void this.refresh(); }
  closed(): void { this.clear(++this.generation); }
  /** An applied edit, undo or redo may change the rows: stale until the refetch (or a rebuild's) lands. */
  editApplied(): void {
    this.opts.store.patch('motion', { stale: true });
    void this.refresh();
  }

  /** Fetches the whole talk's rows; with nothing editable open the slice is cleared instead. */
  async refresh(): Promise<void> {
    const gen = ++this.generation;
    const client = this.opts.store.state.editing.canEdit ? this.opts.client() : undefined;
    if (!client) { this.clear(gen); return; }
    let result: CuesResult;
    try {
      result = await cues(client);
    } catch (e) {
      // The last rows are dropped too, so nothing locks on rows that may be stale.
      if (gen === this.generation) this.clear(gen, message(e));
      return;
    }
    if (gen !== this.generation) return;
    this.opts.store.set('motion', { cues: result.cues, files: result.digests, generation: gen, error: null, stale: false });
  }

  private clear(generation: number, error: string | null = null): void {
    this.opts.store.set('motion', { ...initialMotion, generation, error });
  }
}

export function installMotion(app: App): MotionController {
  const motion = new MotionController({ store: app.store, client: () => app.sidecar.current?.client });
  // After the canvas's hooks, which set canEdit on open.
  app.talk.addHooks(motion);
  let applied = app.editing.edits.state.applied;
  // Fires before the edit reloads the spine, so no command sees the new builds with the old rows.
  app.editing.edits.subscribe((s) => {
    if (s.applied === applied) return;
    applied = s.applied;
    motion.editApplied();
  });
  installConversions(app);
  return motion;
}

type CueKey = CommandOf<'motion.toBuild'>['key'];

const sameKey = (a: CueKey, b: CueKey) => a.method === b.method && a.sel === b.sel && a.nth === b.nth && a.text === b.text;

/** The beat's builds as build steps; throws the refusal the status line shows. */
function beatSteps(app: App, ref: string) {
  const steps = asSteps(beatBuilds(app, ref));
  if (!steps) throw new Error(INVALID_STEP);
  return steps;
}

function toBuildOp(app: App, m: CommandOf<'motion.toBuild'>): EditOp {
  if (app.store.state.motion.stale) throw new Error(ROWS_STALE);
  const cue = app.store.state.motion.cues.find((c) => c.beat === m.ref && c.origin === 'js' && c.key && sameKey(c.key, m.key));
  if (!cue) throw new Error('The cue changed; wait for the rows to reload.');
  const rows = beatRows(app.store.state.motion.cues, m.ref);
  const row = rows.find((r) => sameKey(r.key, m.key))!;
  return cueToBuildOp(m.ref, row, rows, beatSteps(app, m.ref));
}

/**
 * motion.toBuild and motion.toScript: one batch each, so one undo step; a refusal goes to the pane's
 * status. They run on the anim.* edits' chain, so each reads the builds the previous edit wrote.
 */
function installConversions(app: App): void {
  const serially = editChain(app);
  const status = refusalStatus(app);
  const run = (compute: () => EditOp) => serially(async () => {
    let op: EditOp;
    try {
      checkEditable(app);
      op = compute();
    } catch (e) {
      status.refuse(message(e));
      return;
    }
    status.accepted();
    await app.editing.apply(op);
  });
  app.commands
    .on('motion.toBuild', (m) => run(() => toBuildOp(app, m)))
    .on('motion.toScript', (m) => run(() => buildToCueOp(m.ref, beatSteps(app, m.ref), m.index)));
}
