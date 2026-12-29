// Navigator thumbnails, the inspector's spine view and the transport (Phase 5).
// This feature's commands (validated by the main process before they run).
import { cmd } from './common.ts';

export const thumbsCommands = [
  cmd('thumbs.noop'),
] as const;
