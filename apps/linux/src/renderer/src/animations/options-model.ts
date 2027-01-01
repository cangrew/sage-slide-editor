// The Effect Options panel's view model (Direct Building B6.7): one build step's Start, Delay,
// Duration, Easing, Repeat (emphasis presets only), Stagger (steps that lower to anim calls only)
// and a control per preset param, and the clamped anim.set each change commits. Pure.
import type { BuildRow, StepStart } from '@sage/app-core/animation-model';
import type { Preset } from '@sage/app-core/preset-protocol';
import type { CommandOf } from '../../../shared/commands.ts';

type ParamDef = Preset['params'][string];

export type ParamControl =
  | { kind: 'number'; key: string; label: string; value: number; min?: number; max?: number; step?: number }
  | { kind: 'enum'; key: string; label: string; value: string; options: string[] }
  | { kind: 'color'; key: string; label: string; value: string };

export interface OptionsView {
  start: StepStart;
  delay: number;
  duration: number;
  ease: string | null;
  /** The step has a dur, ease and stagger (show and hide run instantly). */
  timed: boolean;
  /** Null when repeat does not apply. */
  repeat: number | null;
  /** Null when stagger does not apply. */
  stagger: number | null;
  params: ParamControl[];
}

export type OptionPatch = Omit<CommandOf<'anim.set'>, 'type' | 'ref' | 'index' | 'preset'>;

/** core's MAX_SECONDS and anim.set's repeat cap. */
const MAX_SECONDS = 60;
export const MAX_REPEAT = 100;
/** The engine's named eases (core's EASE_NAMES), shown first in the Easing menu. */
export const EASES = ['out', 'inOut', 'in', 'spring', 'linear'] as const;
const STARTS: readonly unknown[] = ['beat', 'with', 'after'];
/** The default dur of each build effect (core's EFFECT_SHAPES). */
const EFFECT_DURS: Readonly<Record<string, number>> = { in: 1, out: 0.6 };
const INSTANT_EFFECTS: readonly unknown[] = ['show', 'hide'];

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const seconds = (v: number): number => clamp(v, 0, MAX_SECONDS);
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const fields = (row: BuildRow): Record<string, unknown> =>
  (typeof row.step === 'object' && row.step !== null ? row.step as Record<string, unknown> : {});

function paramControl(key: string, def: ParamDef, value: unknown): ParamControl {
  const label = def.label ?? key;
  if (def.type === 'number') {
    const { min, max, step } = def;
    return { kind: 'number', key, label, value: num(value, def.default), ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }), ...(step === undefined ? {} : { step }) };
  }
  const text = typeof value === 'string' ? value : def.default;
  return def.type === 'enum'
    ? { kind: 'enum', key, label, value: text, options: Object.keys(def.values) }
    : { kind: 'color', key, label, value: text };
}

/** Whether the step lowers to anim calls: an in or out effect, or a preset with an anim call. */
function staggers(step: Record<string, unknown>, preset: Preset | null): boolean {
  if (step.effect !== undefined) return step.effect === 'in' || step.effect === 'out';
  return !!preset?.calls.some((c) => c.fn === 'anim');
}

export function optionsView(row: BuildRow, preset: Preset | null): OptionsView {
  const step = fields(row);
  const values = typeof step.params === 'object' && step.params !== null ? step.params as Record<string, unknown> : {};
  const fallbackDur = preset?.dur ?? EFFECT_DURS[String(step.effect)] ?? 1;
  const timed = !INSTANT_EFFECTS.includes(step.effect);
  return {
    start: (STARTS.includes(step.start) ? step.start : 'beat') as StepStart,
    delay: num(step.t, 0),
    duration: num(step.dur, fallbackDur),
    ease: typeof step.ease === 'string' ? step.ease : null,
    timed,
    repeat: row.category === 'emphasis' && preset ? num(step.repeat, 1) : null,
    stagger: timed && staggers(step, preset) ? num(step.stagger, 0) : null,
    params: Object.entries(preset?.params ?? {}).map(([key, def]) => paramControl(key, def, values[key])),
  };
}

type ParamValue = NonNullable<OptionPatch['params']>[string];

function clampParam(value: ParamValue, def: ParamDef | undefined): ParamValue {
  if (typeof value !== 'number' || def?.type !== 'number') return value;
  return clamp(value, def.min ?? -Infinity, def.max ?? Infinity);
}

const mapDefined = <T>(v: T | null | undefined, f: (v: T) => T): T | null | undefined => (v === null || v === undefined ? v : f(v));

/** The anim.set for a change to the row's step, with times, repeat and number params clamped. */
export function setCommand(row: BuildRow, patch: OptionPatch, preset: Preset | null): CommandOf<'anim.set'> {
  const clamped: OptionPatch = {
    ...patch,
    ...(patch.t === undefined ? {} : { t: seconds(patch.t) }),
    ...(patch.dur === undefined ? {} : { dur: mapDefined(patch.dur, seconds) }),
    ...(patch.stagger === undefined ? {} : { stagger: mapDefined(patch.stagger, seconds) }),
    ...(patch.repeat === undefined ? {} : { repeat: mapDefined(patch.repeat, (n) => clamp(Math.round(n), 1, MAX_REPEAT)) }),
    ...(patch.params === undefined ? {} : {
      params: Object.fromEntries(Object.entries(patch.params).map(([k, v]) => [k, clampParam(v, preset?.params[k])])),
    }),
  };
  return { type: 'anim.set', ref: row.beat, index: row.index, ...clamped } as CommandOf<'anim.set'>;
}
