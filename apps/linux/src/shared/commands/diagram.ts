// Diagram editing: entering and leaving an SVG drawing in the canvas. This feature's commands
// (validated by the main process before they run). No bare accelerator: plain Return and Escape
// stay with text fields and the canvas's own keys.
import { z } from 'zod';
import { cmd } from './common.ts';

/** The part kinds whose points Edit Points (node mode) edits. */
export const POINT_KINDS: ReadonlySet<string> = new Set(['path', 'polyline', 'polygon']);

export const diagramCommands = [
  cmd('diagram.enterDrawing'),
  cmd('diagram.leaveDrawing'),
  /** Enters node mode on the selected path, polyline or polygon; done leaves it. */
  cmd('diagram.editPoints', { done: z.literal(true).optional() }),
] as const;
