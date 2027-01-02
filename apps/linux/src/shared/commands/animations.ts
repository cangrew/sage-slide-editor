// The Animation pane and the preset catalog (Direct Building B6).
// This feature's commands (validated by the main process before they run).
import { z } from 'zod';
import { presetScopeSchema } from '@sage/app-core/preset-protocol';
import { cmd, id } from './common.ts';

/** A build step's index in its beat's builds array. */
const index = z.number().int().min(0).max(10_000);
const seconds = z.number().finite().min(0).max(60);
/** At most as many params as a preset may declare (MAX_PARAMS in the core preset schema). */
const MAX_PARAMS = 16;
const paramKey = z.string().min(1).max(64);
const paramValue = z.union([z.number().finite(), z.string().max(512), z.boolean()]);
/** The key count is checked on the raw object, before zod parses every value. */
const paramRecord = <V extends z.ZodType>(value: V) => z.unknown()
  .refine((r) => typeof r !== 'object' || r === null || Object.keys(r).length <= MAX_PARAMS, `at most ${MAX_PARAMS} params`)
  .pipe(z.record(paramKey, value));
/** Preset params are scalars: a null value removes one. */
const params = paramRecord(paramValue.nullable());
/** A new step's params: nothing to remove, so no null values. */
const newParams = paramRecord(paramValue);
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
    target: id, preset: id, scope: presetScopeSchema.optional(),
    params: newParams.optional(), dur: seconds.optional(), loop: z.boolean().optional(),
  }),
  cmd('anim.previewStop'),
  // Plays beat ref from the previous hold to its own; playFrom starts just before a row's beat-relative start.
  cmd('anim.playBeat', { ref: id }),
  cmd('anim.playFrom', { ref: id, start: seconds }),
  // The personal library (B6.9): the main process owns the files; the sidecar sees only text.
  cmd('preset.saveToLibrary', { id, scope: z.enum(['builtin', 'talk']), replace: z.boolean().optional() }),
  cmd('preset.copyToTalk', { id, scope: z.enum(['builtin', 'library']) }),
  // Refused for anything but a library preset.
  cmd('preset.delete', { id, scope: z.enum(['builtin', 'library', 'talk']) }),
  cmd('preset.export', { id, scope: z.enum(['builtin', 'library', 'talk']) }),
  cmd('presets.import'),
  // Animation Painter: copies the selected element's steps to the next selection (sticky until cancelled).
  cmd('anim.paintArm', { sticky: z.boolean().optional() }),
  cmd('anim.paintCancel'),
] as const;
