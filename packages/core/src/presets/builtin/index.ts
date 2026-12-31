// presets/builtin: the built-in sage-preset/1 library, loaded as JSON modules so vitest, tsx and
// the sidecar's esbuild bundle all carry the same documents. Shipped ids never change.
import emphasis from './emphasis.json' with { type: 'json' };
import entrance from './entrance.json' with { type: 'json' };
import exit from './exit.json' with { type: 'json' };
import path from './path.json' with { type: 'json' };
import { parsePreset, type Preset } from '../schema.ts';

/** Freezes a parsed document and everything under it, so the shared catalog cannot be edited. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function load(raw: unknown): Preset {
  const { preset, problems } = parsePreset(raw);
  if (!preset) throw new Error(`a built-in preset is invalid: ${problems.join('; ')}`);
  return deepFreeze(preset);
}

export const BUILTIN_PRESETS: readonly Preset[] = Object.freeze([...entrance, ...emphasis, ...exit, ...path].map(load));
