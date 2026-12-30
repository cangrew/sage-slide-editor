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
const NUMERIC_KEYS = ['dur', 'repeat', 'stagger'] as const;

export interface BuildStepCheck { errors: string[]; warnings: string[] }

const isEffect = (v: unknown): v is BuildEffect => typeof v === 'string' && Object.hasOwn(BUILD_EFFECTS, v);

function sourceErrors(step: Record<string, unknown>): string[] {
  const hasEffect = step.effect !== undefined;
  const hasPreset = step.preset !== undefined;
  if (hasEffect && hasPreset) return ['a step has both effect and preset; use one'];
  if (!hasEffect && !hasPreset) return ['a step needs an effect or a preset'];
  if (hasEffect && !isEffect(step.effect)) return [`unknown effect "${String(step.effect)}" (use ${effectList()})`];
  return [];
}

function effectList(): string {
  const names = Object.keys(BUILD_EFFECTS);
  return `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

function valueErrors(step: Record<string, unknown>): string[] {
  const start = step.start;
  const startErr = start !== undefined && !(STARTS as readonly unknown[]).includes(start)
    ? [`start must be beat, with or after, not ${JSON.stringify(start)}`] : [];
  const numErrs = NUMERIC_KEYS
    .filter((k) => step[k] !== undefined && (typeof step[k] !== 'number' || !Number.isFinite(step[k])))
    .map((k) => `${k} must be a number`);
  return [...startErr, ...numErrs];
}

function unknownKeyWarnings(step: Record<string, unknown>): string[] {
  const own: readonly string[] = isEffect(step.effect) ? BUILD_EFFECTS[step.effect] : [];
  const known = new Set<string>([...STEP_KEYS, ...own]);
  return Object.keys(step).filter((k) => !known.has(k)).map((k) => `unknown step key "${k}"`);
}

/** Check one build step: exactly one of effect or preset, a known effect, valid start and numbers. */
export function checkBuildStep(step: Record<string, unknown>): BuildStepCheck {
  return {
    errors: [...sourceErrors(step), ...valueErrors(step)],
    warnings: unknownKeyWarnings(step),
  };
}
