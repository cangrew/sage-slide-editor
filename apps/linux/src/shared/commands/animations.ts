// The Animation pane and the preset catalog (Direct Building B6).
// This feature's commands (validated by the main process before they run).
import { cmd, id } from './common.ts';

export const animationsCommands = [
  cmd('animations.show'),
  cmd('animations.reload'),
  cmd('animations.select', { id: id.nullable() }),
] as const;
