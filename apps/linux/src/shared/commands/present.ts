// Presenting: audience and presenter windows, displays (Phase 8).
// This feature's commands (validated by the main process before they run).
import { z } from 'zod';
import { cmd } from './common.ts';

export const displayChoiceSchema = z.object({
  id: z.number().int().min(0).max(2 ** 53),
  name: z.string().max(512),
});

export const presentCommands = [
  // Play > Present / Rehearse, from the canvas's current time.
  cmd('present.start', { mode: z.enum(['present', 'rehearse']) }),
  cmd('present.end'),
  // The presenter window's NOW <webview> is ready: it becomes the mirror film.
  cmd('present.attachMirror', { webContentsId: z.number().int().positive() }),
  // null: Automatic.
  cmd('present.chooseDisplay', { role: z.enum(['audience', 'presenter']), choice: displayChoiceSchema.nullable() }),
  cmd('present.swapDisplays'),
  // Brings the other presenting window to the front when both share a display.
  cmd('present.toggleFront'),
  // The presenter header's Displays button: the same menu as the Play menu's, popped up there.
  cmd('present.displaysMenu', { x: z.number().int().min(0).max(100_000), y: z.number().int().min(0).max(100_000) }),
] as const;
