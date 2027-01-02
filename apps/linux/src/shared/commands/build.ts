// Direct building: insert, delete, duplicate, arrange and images, plus the routed Cut, Copy and
// Paste. This feature's commands (validated by the main process before they run); each acts on
// the current editing selection, which main owns.
import { z } from 'zod';
import { cmd, id } from './common.ts';
import { ELEMENT_ID_PATTERN } from '../element-id.ts';

/** What Insert makes in place. An image goes through build.insertImage (a file dialog). */
export const INSERT_KINDS = ['text', 'box', 'ellipse', 'arrow', 'line'] as const;
export type InsertKind = (typeof INSERT_KINDS)[number];

export const ARRANGE_DIRECTIONS = ['front', 'back', 'forward', 'backward'] as const;
export type ArrangeDirection = (typeof ARRANGE_DIRECTIONS)[number];

/** One side of build.timing: which beat, when, how long and which preset. Left out: unchanged. */
const timingSide = z.object({
  beat: id.optional(),
  t: z.number().finite().optional(),
  dur: z.number().finite().nullable().optional(),
  preset: id.optional(),
  params: z.record(z.string(), z.unknown()).optional(),
}).refine((s) => s.params === undefined || s.preset !== undefined, { message: 'params need a preset', path: ['params'] });
export type TimingSide = z.infer<typeof timingSide>;

/** An element id that is a plain CSS identifier, so '#' + id selects that element only. */
const elementId = id.regex(ELEMENT_ID_PATTERN, 'an element id is a CSS identifier');

/** Appears is never 'never' (every element appears); Leaves may be, which removes its exit. */
const timingArgs = { id: elementId, appears: timingSide.optional(), leaves: z.union([z.literal('never'), timingSide]).optional() };
export type TimingArgs = z.infer<z.ZodObject<typeof timingArgs>>;

export const buildCommands = [
  cmd('build.insert', { kind: z.enum(INSERT_KINDS) }),
  cmd('build.delete'),
  cmd('build.duplicate'),
  cmd('build.arrange', { to: z.enum(ARRANGE_DIRECTIONS) }),
  cmd('build.insertImage'),
  cmd('build.replaceImage'),
  cmd('build.timing', timingArgs),
  cmd('edit.cut'),
  cmd('edit.copy'),
  cmd('edit.paste'),
] as const;
