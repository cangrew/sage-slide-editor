// Path-scoped pruning of the undo and redo stacks after an outside (or Claude) change, so a
// change to some files drops only the entries it invalidates instead of clearing history.
import type { UndoEntry } from './edit-session.ts';

export interface PrunedStacks {
  readonly undo: readonly UndoEntry[];
  readonly redo: readonly UndoEntry[];
  /** How many entries were dropped from both stacks together. */
  readonly dropped: number;
}

/** The files an entry touches: the keys of its inverse's digests. */
const filesOf = (e: UndoEntry): readonly string[] => Object.keys(e.inverse.digests);

/**
 * Scans one stack from the top (last element) down with a tainted set seeded by `paths`. An
 * entry that touches a tainted file is dropped and all its files become tainted, because the
 * entries below it expected those files as the dropped entry would have left them. A file in
 * `rebasable` taints only after the first kept entry that touches it: the sidecar rebases that
 * entry across the logged change, but logs no step for the rebased revert, so an entry below
 * it could never find a chain.
 */
function pruneStack(stack: readonly UndoEntry[], paths: readonly string[], rebasable: readonly string[]): readonly UndoEntry[] {
  const tainted = new Set(paths);
  const kept: UndoEntry[] = [];
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const e = stack[i]!;
    const files = filesOf(e);
    if (files.some((f) => tainted.has(f))) files.forEach((f) => tainted.add(f));
    else {
      kept.push(e);
      files.filter((f) => rebasable.includes(f)).forEach((f) => tainted.add(f));
    }
  }
  return kept.reverse();
}

/**
 * Drops the undo and redo entries that a change to `paths` invalidates, transitively.
 *
 * Invariant: when each kept entry is reached (every kept entry above it on its stack applied
 * first), every file it touches holds exactly the bytes its inverse's digests expect, so the
 * sidecar applies it without an EditConflict. Kept entries above it touch only untainted files,
 * which neither the outside change nor a dropped entry altered. The exception is a `rebasable`
 * file: the one entry kept for it relies on talk.revert rebasing over the logged change, and
 * may still conflict (which prunes it then).
 *
 * Assumption: every entry's inverse lists a digest for each file it touches (each patched file
 * appears in `digests`). An entry that patched a file it did not list would escape the taint.
 *
 * The two stacks are scanned independently: both start from the current files, and dropping an
 * undo entry does not change what a redo entry expects.
 */
export function pruneStacks(
  undo: readonly UndoEntry[],
  redo: readonly UndoEntry[],
  paths: readonly string[],
  rebasable: readonly string[] = [],
): PrunedStacks {
  const keptUndo = pruneStack(undo, paths, rebasable);
  const keptRedo = pruneStack(redo, paths, rebasable);
  return {
    undo: keptUndo,
    redo: keptRedo,
    dropped: undo.length - keptUndo.length + redo.length - keptRedo.length,
  };
}
