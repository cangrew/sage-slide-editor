// builds.ts: the rules for one declarative build step (PLAN 3.4). The schema accepts any step so a
// typo never nulls the spine; checkBuildStep says what is wrong with it (A3.4 reports these as
// build-step-invalid diagnostics).

/** Each built-in effect and the effect-specific keys it reads. */
export const BUILD_EFFECTS = {
  in: ['dur', 'x', 'y', 'scale', 'blur', 'ease', 'stagger'],
  out: ['dur', 'x', 'y', 'scale', 'blur', 'ease', 'stagger'],
  show: [],
  hide: [],
} as const satisfies Record<string, readonly string[]>;

export type BuildEffect = keyof typeof BUILD_EFFECTS;

/** Keys any step may carry, whatever its effect or preset. */
export const STEP_KEYS = ['sel', 't', 'effect', 'preset', 'params', 'start', 'dur', 'ease', 'repeat', 'stagger'] as const;

const STARTS = ['beat', 'with', 'after'] as const;
const NONNEGATIVE_KEYS = ['t', 'dur', 'stagger'] as const;

export interface BuildStepCheck { errors: string[]; warnings: string[] }

const isEffect = (v: unknown): v is BuildEffect => typeof v === 'string' && Object.hasOwn(BUILD_EFFECTS, v);

function sourceErrors(step: Record<string, unknown>): string[] {
  const hasEffect = step.effect !== undefined;
  const hasPreset = step.preset !== undefined;
  if (hasEffect && hasPreset) return ['a step has both effect and preset; use one'];
  if (!hasEffect && !hasPreset) return ['a step needs an effect or a preset'];
  if (hasEffect && !isEffect(step.effect)) return [`unknown effect "${String(step.effect)}" (use ${effectList()})`];
  if (hasPreset && typeof step.preset !== 'string') return ['preset must be a string'];
  return [];
}

function effectList(): string {
  const names = Object.keys(BUILD_EFFECTS);
  return `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

const isNonnegative = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isRepeatCount = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 1;

function startErrors(step: Record<string, unknown>): string[] {
  const start = step.start;
  if (start !== undefined && !(STARTS as readonly unknown[]).includes(start)) {
    return [`start must be beat, with or after, not ${JSON.stringify(start)}`];
  }
  // with and after steps anchor to the previous step, so only a beat start needs its own t.
  const isBeatStart = start === undefined || start === 'beat';
  return isBeatStart && step.t === undefined ? ['a step that starts at the beat needs t'] : [];
}

function numberErrors(step: Record<string, unknown>): string[] {
  const rangeErrs = NONNEGATIVE_KEYS
    .filter((k) => step[k] !== undefined && !isNonnegative(step[k]))
    .map((k) => `${k} must be a number of 0 or more`);
  const repeatErr = step.repeat !== undefined && !isRepeatCount(step.repeat)
    ? ['repeat must be a whole number of 1 or more'] : [];
  return [...rangeErrs, ...repeatErr];
}

function valueErrors(step: Record<string, unknown>): string[] {
  return [...startErrors(step), ...numberErrors(step)];
}

function unknownKeyWarnings(step: Record<string, unknown>): string[] {
  const own: readonly string[] = isEffect(step.effect) ? BUILD_EFFECTS[step.effect] : [];
  const known = new Set<string>([...STEP_KEYS, ...own]);
  return Object.keys(step).filter((k) => !known.has(k)).map((k) => `unknown step key "${k}"`);
}

/**
 * Check one build step: exactly one of effect or preset, a known effect, a string preset, a valid
 * start, t when the step starts at the beat, nonnegative t, dur and stagger, and a repeat of 1 or more.
 */
export function checkBuildStep(step: Record<string, unknown>): BuildStepCheck {
  return {
    errors: [...sourceErrors(step), ...valueErrors(step)],
    warnings: unknownKeyWarnings(step),
  };
}
