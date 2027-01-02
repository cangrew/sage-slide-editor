// Diagram editing: entering and leaving an SVG drawing in the canvas, and inserting a shape into
// the entered one. This feature's commands (validated by the main process before they run). No
// bare accelerator: plain Return and Escape stay with text fields and the canvas's own keys.
import { z } from 'zod';
import type { ShapeKind } from '@sage/app-core/svg-shapes';
import { cmd } from './common.ts';

/** What Insert Shape in Drawing makes, in menu order. */
export const SHAPE_KINDS = ['rect', 'roundRect', 'ellipse', 'line', 'arrow', 'text'] as const satisfies readonly ShapeKind[];

export const diagramCommands = [
  cmd('diagram.enterDrawing'),
  cmd('diagram.leaveDrawing'),
  cmd('diagram.insertShape', { kind: z.enum(SHAPE_KINDS) }),
] as const;
