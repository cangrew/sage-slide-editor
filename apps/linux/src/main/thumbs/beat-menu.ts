// The navigator's beat menu (BeatMenu in EditingViews.swift): insert, duplicate, move within
// the chapter, delete. Pure: it says what the menu holds; install.ts pops it up.
import { BeatOps, type SpineSnapshot } from '@sage/app-core/inspector';
import type { EditOp } from '@sage/app-core/edit-protocol';
import type { Hold } from '@sage/app-core/talk-folder';

export type BeatMenuItem =
  | { kind: 'action'; label: string; op: EditOp | undefined; destructive?: boolean }
  | { kind: 'separator' }
  | { kind: 'info'; label: string };

export function beatMenuItems(hold: Hold, spine: SpineSnapshot | undefined, canEdit: boolean): BeatMenuItem[] {
  const ref = hold.beat;
  if (!ref || !spine || !canEdit) {
    return [{ kind: 'info', label: canEdit ? 'This hold has no beat in talk.json' : 'Read-only talk' }];
  }
  return [
    { kind: 'action', label: 'Insert Empty Beat After', op: BeatOps.insertAfter(ref, spine) },
    { kind: 'action', label: 'Duplicate Beat', op: BeatOps.duplicate(ref, spine) },
    { kind: 'separator' },
    { kind: 'action', label: 'Move Up', op: BeatOps.move(ref, -1, spine) },
    { kind: 'action', label: 'Move Down', op: BeatOps.move(ref, 1, spine) },
    { kind: 'separator' },
    { kind: 'action', label: 'Delete Beat', op: BeatOps.delete(ref, spine), destructive: true },
  ];
}
