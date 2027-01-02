// The app's side of editing (port of EditSession.swift; PLAN 2 autosave rule, 12.6, 13 risk 5):
// every edit goes to the sidecar at once (talk.edit), and its inverse goes on an undo stack the
// app owns. Undo sends the inverse back (talk.revert), whose own inverse becomes the redo. The
// stack holds only the human's edits. An external change (a terminal, Claude) to some files
// drops only the entries it invalidates, transitively (pruneStacks); one with no paths clears
// both stacks. The sidecar refuses an inverse whose files changed anyway (EditConflict), which
// prunes the files in its data.files (or clears both stacks when the data is missing).
// Claude's own writes reach the stacks only through that pruning; reverting a turn
// (performRevert) is the person's edit, so its re-apply inverse is one undo entry.
//
// State is an immutable snapshot replaced on every change; stacks are never mutated in place.

import { edit, editOpTitle, isEmptyInverse, revert, type EditOp, type EditResult, type Inverse } from './edit-protocol.ts';
import { SidecarError } from './sidecar-client.ts';
import type { SidecarClient } from './sidecar-client.ts';
import { ErrorCode } from './sidecar-protocol.ts';
import { pruneStacks } from './undo-prune.ts';

/** What applies edits: the sidecar client, or a fake in tests. */
export interface EditService {
  edit(op: EditOp): Promise<EditResult>;
  revert(inverse: Inverse): Promise<EditResult>;
}

/** An EditService backed by a sidecar client (talk.edit / talk.revert). */
export function editServiceFor(client: SidecarClient): EditService {
  return { edit: (op) => edit(client, op), revert: (inverse) => revert(client, inverse) };
}

export interface UndoEntry {
  readonly title: string;
  readonly inverse: Inverse;
}

export interface EditSessionState {
  readonly undoStack: readonly UndoEntry[];
  readonly redoStack: readonly UndoEntry[];
  /** An edit, undo or redo is queued or in flight. */
  readonly busy: boolean;
  /** The last failure, for the status line (cleared by the next success). */
  readonly lastError: string | undefined;
  /** The last failure's sidecar data code (e.g. 'arrow-edited'), when it had one. */
  readonly lastErrorCode: string | undefined;
  /** Counts applied edits, undos and redos (tests, self-test). */
  readonly applied: number;
  /** How many undo and redo entries the last external change, conflict or turn revert dropped. */
  readonly lastPruned: number;
}

type Stacks = Pick<EditSessionState, 'undoStack' | 'redoStack'>;

const INITIAL: EditSessionState = { undoStack: [], redoStack: [], busy: false, lastError: undefined, lastErrorCode: undefined, applied: 0, lastPruned: 0 };
const NO_TALK_MESSAGE = 'No talk is open for editing.';
const REVERT_TITLE = 'Revert Claude\'s changes';

export class EditSession {
  private snapshot: EditSessionState = INITIAL;
  private readonly listeners = new Set<(s: EditSessionState) => void>();
  private tail: Promise<unknown> = Promise.resolve();
  private pending = 0;

  service: EditService | undefined;
  /** Called after every successful edit, undo or redo. */
  onApplied: (result: EditResult) => void = () => {};

  constructor(service?: EditService) { this.service = service; }

  get state(): EditSessionState { return this.snapshot; }
  get undoStack(): readonly UndoEntry[] { return this.snapshot.undoStack; }
  get redoStack(): readonly UndoEntry[] { return this.snapshot.redoStack; }
  get lastError(): string | undefined { return this.snapshot.lastError; }
  get lastErrorCode(): string | undefined { return this.snapshot.lastErrorCode; }
  get canUndo(): boolean { return this.snapshot.undoStack.length > 0; }
  get canRedo(): boolean { return this.snapshot.redoStack.length > 0; }
  get undoTitle(): string { return titled('Undo', this.snapshot.undoStack.at(-1)); }
  get redoTitle(): string { return titled('Redo', this.snapshot.redoStack.at(-1)); }

  subscribe(listener: (s: EditSessionState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private update(patch: Partial<EditSessionState>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const l of [...this.listeners]) l(this.snapshot);
  }

  /** Applies one edit; on success its inverse goes on the undo stack and the redo stack empties. */
  perform(op: EditOp): Promise<EditResult | undefined> {
    return this.serially(async () => {
      const service = this.service;
      if (!service) {
        this.update({ lastError: NO_TALK_MESSAGE, lastErrorCode: undefined });
        return undefined;
      }
      try {
        const r = await service.edit(op);
        this.succeeded(r, this.pushed(editOpTitle(op), r));
        return r;
      } catch (error) {
        this.failed(error);
        return undefined;
      }
    });
  }

  /**
   * Runs an edit made through another method that returns an EditResult (theme.apply,
   * fonts.add), in line with the other edits; its inverse goes on the undo stack as `title`.
   * Resolves with the method's whole result; rejects with what it threw (lastError is set too).
   */
  async performOther<R>(title: string, work: () => Promise<R>, toEdit: (r: R) => EditResult): Promise<R> {
    const outcome = await this.serially(async (): Promise<{ ok: true; value: R } | { ok: false; error: unknown }> => {
      try {
        const value = await work();
        const e = toEdit(value);
        this.succeeded(e, this.pushed(title, e));
        return { ok: true, value };
      } catch (error) {
        this.failed(error);
        return { ok: false, error };
      }
    });
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  }

  /**
   * Reverts Claude's last turn (or one file of it) in line with the other edits: `inverse` is
   * what inverseForFiles built from the turn. Its own inverse, which re-applies Claude's work,
   * goes on the undo stack as one entry, and the redo entries on the reverted files are pruned.
   * Rejects with what the sidecar threw; an EditConflict leaves both stacks and lastError alone
   * so the caller can report it on the turn.
   */
  performRevert(inverse: Inverse): Promise<EditResult> {
    return this.serially(async () => {
      const service = this.service;
      if (!service) throw new Error(NO_TALK_MESSAGE);
      try {
        const r = await service.revert(inverse);
        this.succeeded(r, this.revertPushed(inverse, r));
        return r;
      } catch (error) {
        if (!EditSession.isConflict(error)) this.update({ lastError: EditSession.describe(error) });
        throw error;
      }
    });
  }

  /** The stacks after a turn revert: its re-apply entry on undo, redo pruned by the files. */
  private revertPushed(inverse: Inverse, r: EditResult): Stacks & { lastPruned: number } {
    const files = [...Object.keys(inverse.digests), ...Object.keys(r.inverse.digests), ...r.changed];
    const { redo, dropped } = pruneStacks([], this.snapshot.redoStack, files);
    const undoStack = isEmptyInverse(r.inverse) ? this.snapshot.undoStack : [...this.snapshot.undoStack, { title: REVERT_TITLE, inverse: r.inverse }];
    return { undoStack, redoStack: redo, lastPruned: dropped };
  }

  undo(): Promise<EditResult | undefined> { return this.step(true); }
  redo(): Promise<EditResult | undefined> { return this.step(false); }

  /**
   * Someone else changed `paths` (all files when omitted): drops the entries that change
   * invalidates, after any queued or in-flight edit lands. Resolves with how many were dropped.
   */
  externalChange(paths?: readonly string[]): Promise<number> {
    return this.serially(async () => this.prune(paths));
  }

  /**
   * Prunes both stacks by `paths` (clears them when undefined) and records the dropped count,
   * merging `also(dropped)` into the same update so subscribers never see a half-done prune.
   */
  private prune(paths: readonly string[] | undefined, also: (dropped: number) => Partial<EditSessionState> = () => ({})): number {
    const { undoStack, redoStack } = this.snapshot;
    const p = paths ? pruneStacks(undoStack, redoStack, paths) : { undo: [], redo: [], dropped: undoStack.length + redoStack.length };
    this.update({ undoStack: p.undo, redoStack: p.redo, lastPruned: p.dropped, ...also(p.dropped) });
    return p.dropped;
  }

  /** Forgets everything (a talk was opened or closed). */
  reset(): void {
    this.update({ undoStack: [], redoStack: [], lastError: undefined, lastErrorCode: undefined });
  }

  /** The stacks after a new edit: its inverse on top of undo (unless a no-op), redo emptied. */
  private pushed(title: string, r: EditResult): Stacks {
    if (isEmptyInverse(r.inverse)) return { undoStack: this.snapshot.undoStack, redoStack: this.snapshot.redoStack };
    return { undoStack: [...this.snapshot.undoStack, { title, inverse: r.inverse }], redoStack: [] };
  }

  private step(undo: boolean): Promise<EditResult | undefined> {
    return this.serially(async () => {
      const service = this.service;
      const from = undo ? this.snapshot.undoStack : this.snapshot.redoStack;
      const entry = from.at(-1);
      if (!service || !entry) return undefined;
      try {
        const r = await service.revert(entry.inverse);
        const moved: UndoEntry = { title: entry.title, inverse: r.inverse };
        const s = this.snapshot;
        this.succeeded(r, undo
          ? { undoStack: s.undoStack.slice(0, -1), redoStack: [...s.redoStack, moved] }
          : { redoStack: s.redoStack.slice(0, -1), undoStack: [...s.undoStack, moved] });
        return r;
      } catch (error) {
        if (EditSession.isConflict(error)) {
          this.conflicted(undo, entry, EditSession.conflictFiles(error));
        } else {
          this.failed(error);
        }
        return undefined;
      }
    });
  }

  /**
   * An EditConflict on `entry`: prunes the named files plus the entry's own (so the refused
   * entry and everything depending on it go, on both stacks), or clears without data.
   */
  private conflicted(undo: boolean, entry: UndoEntry, files: readonly string[] | undefined): void {
    const seed = files ? [...files, ...Object.keys(entry.inverse.digests)] : undefined;
    this.prune(seed, (total) => ({ lastError: conflictMessage(undo, files ? total : undefined), lastErrorCode: undefined }));
  }

  private succeeded(r: EditResult, stacks: Stacks & Partial<EditSessionState>): void {
    this.update({ ...stacks, lastError: undefined, lastErrorCode: undefined, applied: this.snapshot.applied + 1 });
    this.onApplied(r);
  }

  private failed(error: unknown): void {
    const data = error instanceof SidecarError ? error.rpcError?.data : undefined;
    const code = data && typeof data === 'object' && !Array.isArray(data) ? data.code : undefined;
    this.update({ lastError: EditSession.describe(error), lastErrorCode: typeof code === 'string' ? code : undefined });
  }

  /** Runs edits one at a time in the order they were asked for. */
  private serially<T>(work: () => Promise<T>): Promise<T> {
    this.pending += 1;
    if (!this.snapshot.busy) this.update({ busy: true });
    const run = this.tail.then(work);
    this.tail = run.then(() => undefined, () => undefined);
    return run.finally(() => {
      this.pending -= 1;
      if (this.pending === 0) this.update({ busy: false });
    });
  }

  static isConflict(error: unknown): boolean {
    return error instanceof SidecarError && error.rpcError?.code === ErrorCode.editConflict;
  }

  /** The files an EditConflict names in data.files, or undefined when the data is missing. */
  static conflictFiles(error: unknown): readonly string[] | undefined {
    const data = error instanceof SidecarError ? error.rpcError?.data : undefined;
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
    const files = data['files'];
    return Array.isArray(files) && files.every((f) => typeof f === 'string') ? files as string[] : undefined;
  }

  static describe(error: unknown): string {
    if (error instanceof SidecarError && error.rpcError) {
      const e = error.rpcError;
      return e.code === ErrorCode.editFailed ? `Cannot edit: ${e.message}` : e.message;
    }
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * The status line for a conflict; `dropped` counts entries from both stacks, and is undefined
 * when the history was cleared.
 */
function conflictMessage(undo: boolean, dropped: number | undefined): string {
  const what = dropped === undefined ? 'Undo history cleared.' : `Dropped ${dropped} history ${dropped === 1 ? 'entry' : 'entries'}.`;
  return `The talk changed outside the app since that edit, so it cannot be ${undo ? 'undone' : 'redone'}. ${what}`;
}

function titled(verb: string, entry: UndoEntry | undefined): string {
  return entry ? `${verb} ${entry.title}` : verb;
}
