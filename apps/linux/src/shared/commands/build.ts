// Direct building: insert, delete, duplicate, arrange and images, plus the routed Cut, Copy and
// Paste. This feature's commands (validated by the main process before they run); each acts on
// the current editing selection, which main owns.
import { z } from 'zod';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { cmd } from './common.ts';

/** What Insert makes in place. An image goes through build.insertImage (a file dialog). */
export const INSERT_KINDS = ['text', 'box', 'ellipse', 'arrow', 'line'] as const;
export type InsertKind = (typeof INSERT_KINDS)[number];

export const ARRANGE_DIRECTIONS = ['front', 'back', 'forward', 'backward'] as const;
export type ArrangeDirection = (typeof ARRANGE_DIRECTIONS)[number];

export const buildCommands = [
  cmd('build.insert', { kind: z.enum(INSERT_KINDS) }),
  cmd('build.delete'),
  cmd('build.duplicate'),
  cmd('build.arrange', { to: z.enum(ARRANGE_DIRECTIONS) }),
  cmd('build.insertImage'),
  cmd('build.replaceImage'),
  cmd('edit.cut'),
  cmd('edit.copy'),
  cmd('edit.paste'),
] as const;

/** The edit the inspector's Alt text field sends: one setAttr, so one undo step. */
export function altEdit(id: string, alt: string): EditOp {
  return { op: 'setAttr', args: { id, name: 'alt', value: alt } };
}

/** The Alt text field's commit: a changed text, or alt="" on an image that has no alt yet (decorative). */
export function altCommit(id: string, current: string | undefined, text: string): EditOp | undefined {
  return current === undefined || text !== current ? altEdit(id, text) : undefined;
}
