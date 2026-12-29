// Navigator thumbnails, the inspector's spine view and the transport (Phase 5).
// This feature's commands (validated by the main process before they run).
import { z } from 'zod';
import { cmd, id } from './common.ts';

const holdIndex = z.number().int().positive().max(100_000);

export const thumbsCommands = [
  // A navigator row became visible: its thumbnail moves to the front of the queue.
  cmd('thumbs.request', { index: holdIndex }),
  // A chapter section was collapsed or expanded.
  cmd('thumbs.setCollapsed', { section: id, collapsed: z.boolean() }),
  // The beat menu of a navigator row (insert, duplicate, move, delete).
  cmd('thumbs.beatMenu', { index: holdIndex }),
] as const;
