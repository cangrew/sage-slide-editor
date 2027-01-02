// The motion slice (Direct Building E5a): keeps the open talk's talk.cues rows in AppState for
// the Timing locks, the Animation pane and Claude. Fetches on open, rebuild, failed or not
// (Claude's edits rebuild too), and sidecar restart; clears on close. Every fetch and close
// bumps a generation, and a reply for an older one is dropped.
import { cues, type CuesResult } from '@sage/app-core/cues-protocol';
import type { SidecarClient } from '@sage/app-core/sidecar-client';
import { initialMotion } from '../../shared/state/motion.ts';
import type { AppState } from '../../shared/state.ts';
import type { Store } from '../state/store.ts';
import type { TalkHooks } from '../talk/talk-controller.ts';
import type { App } from '../app.ts';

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
    this.opts.store.set('motion', { cues: result.cues, files: result.digests, loaded: true, generation: gen, error: null });
  }

  private clear(generation: number, error: string | null = null): void {
    this.opts.store.set('motion', { ...initialMotion, generation, error });
  }
}

export function installMotion(app: App): MotionController {
  const motion = new MotionController({ store: app.store, client: () => app.sidecar.current?.client });
  // After the canvas's hooks, which set canEdit on open.
  app.talk.addHooks(motion);
  return motion;
}
