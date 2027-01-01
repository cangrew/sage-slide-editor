// The Animation pane and the preset catalog (Direct Building B6).
// This feature's commands (validated by the main process before they run).
import { z } from 'zod';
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

export const animationsCommands = [
  // gallery opens the preset gallery too (Format > Add Animation...).
  cmd('animations.show', { gallery: z.boolean().optional() }),
  cmd('animations.reload'),
  cmd('animations.select', { id: id.nullable() }),
  // Adds a step to beat ref for sel: a preset (with params) or a build effect. A library preset
  // is copied into talk.json in the same undo step.
  cmd('anim.add', {
    ref: id, sel: id, preset: id.optional(), scope: z.enum(['builtin', 'library', 'talk']).optional(), effect: z.enum(['in', 'out', 'show', 'hide']).optional(),
    params: newParams.optional(), index: index.optional(),
  }).refine((c) => (c.preset === undefined) !== (c.effect === undefined), 'give exactly one of preset and effect')
    .refine((c) => c.params === undefined || c.preset !== undefined, 'params need a preset')
    .refine((c) => c.scope === undefined || c.preset !== undefined, 'a scope needs a preset'),
  cmd('anim.remove', { ref: id, index }),
  cmd('anim.move', { ref: id, from: index, to: index }),
  // Moves step index of beat ref to beat to (at toIndex, or last).
  cmd('anim.moveToBeat', { ref: id, index, to: id, toIndex: index.optional() }),
  // Changes one step: a null dur goes back to the default.
  cmd('anim.set', {
    ref: id, index, start: start.optional(), t: seconds.optional(), dur: seconds.nullable().optional(),
    params: params.optional(), preset: id.optional(),
  }),
  // Previews a preset on element target (a canvas key); the gallery sends one per hover.
  cmd('anim.preview', {
    target: id, preset: id, scope: z.enum(['builtin', 'library', 'talk']).optional(),
    params: newParams.optional(), dur: seconds.optional(), loop: z.boolean().optional(),
  }),
  cmd('anim.previewStop'),
  // The personal library (B6.9): the main process owns the files; the sidecar sees only text.
  cmd('preset.saveToLibrary', { id, scope: z.enum(['builtin', 'talk']), replace: z.boolean().optional() }),
  cmd('preset.copyToTalk', { id, scope: z.enum(['builtin', 'library']) }),
  // Refused for anything but a library preset.
  cmd('preset.delete', { id, scope: z.enum(['builtin', 'library', 'talk']) }),
  cmd('preset.export', { id, scope: z.enum(['builtin', 'library', 'talk']) }),
  cmd('presets.import'),
] as const;
