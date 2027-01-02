// Moving a literal JS entrance or exit into the beat's builds and back (Direct Building E6.2).
// This feature's commands (validated by the main process before they run), and the blocker the
// renderer disables Move to Builds with: the same rule main/motion/install.ts refuses with.
import { z } from 'zod';
import { conversionBlocker, type BuildStep, type CueRow } from '@sage/app-core/cues-model';
import type { Cue } from '../state/motion.ts';
import { cmd, id } from './common.ts';

const cueKey = z.object({
  method: z.string().min(1).max(64), sel: z.string().max(4096).nullable(), nth: z.number().int().min(0).max(10_000),
  text: z.string().max(65_536),
});

export const motionCommands = [
  cmd('motion.toBuild', { ref: id, key: cueKey }),
  cmd('motion.toScript', { ref: id, index: z.number().int().min(0).max(10_000) }),
] as const;

export const INVALID_STEP = 'Remove the invalid build step first.';
/** Move to Builds judges the later-site rule from the rows, so it waits while they predate an edit. */
export const ROWS_STALE = 'Wait for the rows to reload.';

/** A motion row as E6.1's conversion reads it. A row with no key or range counts as a later site. */
function asRow(cue: Cue): CueRow {
  const key = cue.key ?? { method: cue.method, sel: cue.sel, nth: 0, text: cue.method };
  return { key, start: cue.range?.[0] ?? Number.MAX_SAFE_INTEGER, lock: cue.lock, t: cue.t, dur: cue.dur, opts: cue.opts };
}

/** The JS rows of beat `ref`. */
export const beatRows = (cues: readonly Cue[], ref: string): CueRow[] =>
  cues.filter((c) => c.beat === ref && c.origin === 'js').map(asRow);

/** The beat's builds as build steps, or null when one is not an object with a string sel. */
export function asSteps(builds: readonly unknown[]): BuildStep[] | null {
  const ok = builds.every((s) => !!s && typeof s === 'object' && !Array.isArray(s) && typeof (s as { sel?: unknown }).sel === 'string');
  return ok ? (builds as BuildStep[]) : null;
}

/** Why `cue` cannot move into its beat's builds, or null when it can. */
export function toBuildBlocker(cue: Cue, cues: readonly Cue[], builds: readonly unknown[]): string | null {
  const steps = asSteps(builds);
  if (!steps) return INVALID_STEP;
  return conversionBlocker(asRow(cue), beatRows(cues, cue.beat), steps);
}
