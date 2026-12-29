// The Claude pane and the Materials tab (Phase 6).
// This feature's commands (validated by the main process before they run).
import { cmd } from './common.ts';

export const claudeCommands = [
  cmd('claude.noop'),
] as const;
