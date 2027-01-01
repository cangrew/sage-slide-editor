// The Animation pane and the preset catalog (Direct Building B6).
// This feature's commands (validated by the main process before they run).
import { z } from 'zod';
import { cmd, id } from './common.ts';

/** A build step's index in its beat's builds array. */
const index = z.number().int().min(0).max(10_000);
const seconds = z.number().finite().min(0).max(60);
/** Preset params: a null value removes one. */
const params = z.record(z.string().min(1).max(64), z.json());
const start = z.enum(['beat', 'with', 'after']);

export const animationsCommands = [
  cmd('animations.show'),
  cmd('animations.reload'),
  cmd('animations.select', { id: id.nullable() }),
  // Adds a step to beat ref for sel: a preset (with params) or a build effect.
  cmd('anim.add', {
    ref: id, sel: id, preset: id.optional(), effect: z.enum(['in', 'out', 'show', 'hide']).optional(),
    params: params.optional(), index: index.optional(),
  }).refine((c) => (c.preset === undefined) !== (c.effect === undefined), 'give exactly one of preset and effect'),
  cmd('anim.remove', { ref: id, index }),
  cmd('anim.move', { ref: id, from: index, to: index }),
  // Changes one step: a null dur goes back to the default.
  cmd('anim.set', {
    ref: id, index, start: start.optional(), t: seconds.optional(), dur: seconds.nullable().optional(),
    params: params.optional(), preset: id.optional(),
  }),
] as const;
