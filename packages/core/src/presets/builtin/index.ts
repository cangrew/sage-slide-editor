// presets/builtin: the built-in sage-preset/1 library, loaded as JSON modules so vitest, tsx and
// the sidecar's esbuild bundle all carry the same documents. Shipped ids never change.
import entrance from './entrance.json' with { type: 'json' };
import { parsePreset, type Preset } from '../schema.ts';

function load(raw: unknown): Preset {
  const { preset, problems } = parsePreset(raw);
  if (!preset) throw new Error(`a built-in preset is invalid: ${problems.join('; ')}`);
  return Object.freeze(preset);
}

export const BUILTIN_PRESETS: readonly Preset[] = Object.freeze(entrance.map(load));
