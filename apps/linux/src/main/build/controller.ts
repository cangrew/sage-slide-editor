// Direct building (insert, delete, duplicate, arrange, images, the object clipboard). Every action
// first checks that the canvas is editable now; the actions themselves arrive in later steps, so
// for now each one only answers whether it would have run.
import type { AppState } from '../../shared/state.ts';
import type { ArrangeDirection, InsertKind } from '../../shared/commands/build.ts';
// A namespace import, so it sits beside a named ElementResult import of the same module.
import type * as BuildProtocol from '@sage/app-core/build-protocol';
import { SidecarError } from '@sage/app-core/sidecar-client';
import { ErrorCode } from '@sage/app-core/sidecar-protocol';
import type { Store } from '../state/store.ts';

export interface BuildControllerOptions {
  store: Store<AppState>;
  /** The canvas takes edits now (an editable talk, paused, not suspended). */
  editable: () => boolean;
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

  private refuse(status: string): false {
    this.opts.store.set('status', status);
    return false;
  }
}
