// The Animation pane and the preset catalog (Direct Building B6).
// This feature's commands (validated by the main process before they run).
import { z } from 'zod';
import { presetScopeSchema } from '@sage/app-core/preset-protocol';
import { presetDocSchema } from '@sage/app-core/edit-protocol';
import { cmd, id } from './common.ts';

/** A preset editor draft's key (PresetEditorView.key). */
const draftKey = z.number().int();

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
  // The preset editor (B8.2): a draft of a copy of a preset, saved to the talk or the library.
  cmd('preset.editor.open', { id, scope: presetScopeSchema }),
  // key: the draft the sheet edited, so a change sent for a closed draft is dropped. The doc is
  // not rebuilt (an unknown or reserved member would vanish), so presets.expand reports it.
  cmd('preset.editor.update', { key: draftKey, doc: presetDocSchema }),
  cmd('preset.editor.validate'),
  cmd('preset.editor.preview', { target: id, loop: z.boolean().optional() }),
  cmd('preset.editor.saveToTalk', { key: draftKey }),
  cmd('preset.editor.saveToLibrary', { key: draftKey, replace: z.boolean().optional() }),
  cmd('preset.editor.close'),
] as const;
