// Diagram editing: entering and leaving an SVG drawing in the canvas. This feature's commands
// (validated by the main process before they run). No bare accelerator: plain Return and Escape
// stay with text fields and the canvas's own keys.
import { cmd } from './common.ts';

export const diagramCommands = [
  cmd('diagram.enterDrawing'),
  cmd('diagram.leaveDrawing'),
] as const;
