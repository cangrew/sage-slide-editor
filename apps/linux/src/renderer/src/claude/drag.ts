// What a Materials row puts on the drag (its absolute path), and the transcript's stable keys.
import type { ChatEntryView } from '../../../shared/state/claude.ts';

/** The drag type of a material row; the data is its absolute path. */
export const MATERIAL_MIME = 'application/x-sage-material';

/** A stable key for a transcript entry (app-core claude-chat entryId, which the renderer cannot import). */
export function entryKey(e: ChatEntryView): string {
  switch (e.kind) {
    case 'user': return `u${e.id}`;
    case 'assistant': return `a${e.id}`;
    case 'tool': return `t${e.row.id}`;
    case 'notice': return `n${e.id}`;
  }
}
