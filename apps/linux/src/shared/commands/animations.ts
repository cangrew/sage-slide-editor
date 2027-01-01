// The Animation pane and the preset catalog (Direct Building B6).
// This feature's commands (validated by the main process before they run).
import { z } from 'zod';
import { isEase } from '@sage/app-core/animation-model';
import { cmd, id } from './common.ts';

/** A build step's index in its beat's builds array. */
const index = z.number().int().min(0).max(10_000);
const seconds = z.number().finite().min(0).max(60);
/** Preset params: a null value removes one. */
const paramKey = z.string().min(1).max(64);
const params = z.record(paramKey, z.json());
/** A new step's params: nothing to remove, so no null values. */
const newParams = z.record(paramKey, z.json().refine((v) => v !== null, 'a new step has no null params'));
const start = z.enum(['beat', 'with', 'after']);
/** Core's ease rule, so an unknown ease cannot turn a playing step into an invalid one. */
const ease = z.string().max(64).refine(isEase, 'not an ease core accepts');
/** B1.4's repeat range. */
const repeat = z.number().int().min(1).max(10);

export const animationsCommands = [
  cmd('animations.show'),
  cmd('animations.reload'),
  cmd('animations.select', { id: id.nullable() }),
  /** Loads the preset document of the step the Effect Options panel shows, or clears it. */
  cmd('animations.options', { id: id.nullable() }),
  // Adds a step to beat ref for sel: a preset (with params) or a build effect.
  cmd('anim.add', {
    ref: id, sel: id, preset: id.optional(), effect: z.enum(['in', 'out', 'show', 'hide']).optional(),
    params: newParams.optional(), index: index.optional(),
  }).refine((c) => (c.preset === undefined) !== (c.effect === undefined), 'give exactly one of preset and effect')
    .refine((c) => c.params === undefined || c.preset !== undefined, 'params need a preset'),
  cmd('anim.remove', { ref: id, index }),
  cmd('anim.move', { ref: id, from: index, to: index }),
  // Changes one step: a null dur, ease, repeat or stagger goes back to the default.
  cmd('anim.set', {
    ref: id, index, start: start.optional(), t: seconds.optional(), dur: seconds.nullable().optional(),
    params: params.optional(), preset: id.optional(), ease: ease.nullable().optional(),
    repeat: repeat.nullable().optional(), stagger: seconds.nullable().optional(),
  }),
] as const;
