// Direct building (insert, delete, duplicate, arrange, images, the object clipboard). Every action
// first checks that the canvas is editable now; the actions themselves arrive in later steps, so
// for now each one only answers whether it would have run.
import type { AppState } from '../../shared/state.ts';
import type { ArrangeDirection, InsertKind } from '../../shared/commands/build.ts';
import type { Store } from '../state/store.ts';

export interface BuildControllerOptions {
  store: Store<AppState>;
  /** The canvas takes edits now (an editable talk, paused, not suspended). */
  editable: () => boolean;
}

export const PLAYING_STATUS = 'Pause the film to insert or change objects.';
export const NOT_EDITABLE_STATUS = 'Objects can be changed only on a paused, editable talk.';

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

  private refuse(status: string): false {
    this.opts.store.set('status', status);
    return false;
  }
}
