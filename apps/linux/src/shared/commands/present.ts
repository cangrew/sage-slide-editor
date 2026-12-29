// Presenting: audience and presenter windows, displays (Phase 8).
// This feature's commands (validated by the main process before they run).
import { cmd } from './common.ts';

export const presentCommands = [
  cmd('present.noop'),
] as const;
