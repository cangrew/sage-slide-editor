// The theme library, theme editor and font picker (Phase 7).
// This feature's commands (validated by the main process before they run).
import { cmd } from './common.ts';

export const themesCommands = [
  cmd('themes.noop'),
] as const;
