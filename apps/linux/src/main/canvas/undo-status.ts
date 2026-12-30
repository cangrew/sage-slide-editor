// The status line after someone else changed the talk (F3): who changed what, and how many
// undo and redo entries the change invalidated (EditSession.externalChange's dropped count).
import type { ChangeSource } from '@sage/app-core/sidecar-protocol';

const MAX_STATUS_PATHS = 3;

/** The status for a change by `source` to `paths` that dropped `dropped` entries; none for the app's own. */
export function undoStatusAfterChange(source: ChangeSource, paths: readonly string[], dropped: number): string | undefined {
  if (source === 'app') return undefined;
  const head = source === 'claude' ? 'Claude changed' : 'Changed';
  const shown = paths.slice(0, MAX_STATUS_PATHS).join(', ');
  const rest = paths.length > MAX_STATUS_PATHS ? ` and ${paths.length - MAX_STATUS_PATHS} more` : '';
  const undo = dropped === 0
    ? 'Undo history kept.'
    : `Dropped ${dropped} undo ${dropped === 1 ? 'entry' : 'entries'} that depended on it.`;
  return `${head}: ${shown}${rest}. ${undo}`;
}

/** The rebuild's status after a change keeps that change's undo status in front of it. */
export function withRebuildStatus(undoStatus: string, rebuilt: string | null | undefined): string {
  return rebuilt ? `${undoStatus} ${rebuilt}` : undoStatus;
}
