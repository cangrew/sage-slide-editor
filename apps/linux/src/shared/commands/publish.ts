// Publish, export, site staging, settings and onboarding (Phase 7).
// This feature's commands (validated by the main process before they run).
import { cmd } from './common.ts';

export const publishCommands = [
  cmd('publish.noop'),
] as const;
