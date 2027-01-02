// Diagram editing: entering and leaving an SVG drawing in the canvas. This feature's commands
// (validated by the main process before they run). No bare accelerator: plain Return and Escape
// stay with text fields and the canvas's own keys.
import { z } from 'zod';
import { cmd } from './common.ts';

export const diagramCommands = [
  cmd('diagram.enterDrawing'),
  cmd('diagram.leaveDrawing'),
  /** Stale connectors: Reroute All (one batch over those with ids), or one by id or address. */
  cmd('diagram.rerouteAll'),
  cmd('diagram.reroute', { id: z.string().min(1).max(4096) }),
] as const;
