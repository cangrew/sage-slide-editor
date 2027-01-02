// The Effect Options panel's view model (Direct Building B6.7): one build step's Start, Delay,
// Duration, Easing and Stagger (in and out effects only: core's lowerPresetStep reads only params
// and dur), Repeat (hidden until core unrolls it, B1.4) and a control per preset param, and the
// clamped anim.set each change commits. Pure.
import { isColour, type BuildRow } from '@sage/app-core/animation-model';
import type { Preset } from '@sage/app-core/preset-protocol';
import type { CommandOf } from '../../../shared/commands.ts';

type ParamDef = Preset['params'][string];

export type ParamControl =
  | { kind: 'number'; key: string; label: string; value: number }
  | { kind: 'enum'; key: string; label: string; value: string; options: string[] }
  | { kind: 'color'; key: string; label: string; value: string };

export interface OptionsView {
  /** The step's start, or an unknown one as written (core rejects the step) so any choice commits. */
  start: string;
  delay: number;
  duration: number;
  ease: string | null;
  /** The step has a dur (show and hide run instantly). */
  timed: boolean;
  /** Core applies the step's ease and stagger: an in or out effect. */
  eased: boolean;
  /** Null when repeat does not apply, which is always until core unrolls repeat (B1.4). */
  repeat: number | null;
  /** Null when stagger does not apply. */
  stagger: number | null;
  params: ParamControl[];
}

export type OptionPatch = Omit<CommandOf<'anim.set'>, 'type' | 'ref' | 'index' | 'preset'>;

/** core's MAX_SECONDS, and B1.4's repeat cap (anim.set's too). */
const MAX_SECONDS = 60;
export const MAX_REPEAT = 10;
/** The engine's named eases (core's EASE_NAMES), shown first in the Easing menu. */
export const EASES = ['out', 'inOut', 'in', 'spring', 'linear'] as const;
export const STARTS: readonly [string, string][] = [['beat', 'With Beat'], ['with', 'With Previous'], ['after', 'After Previous']];
/** The default dur of each build effect (core's EFFECT_SHAPES). */
const EFFECT_DURS: Readonly<Record<string, number>> = { in: 1, out: 0.6 };
const INSTANT_EFFECTS: readonly unknown[] = ['show', 'hide'];
/** The effects whose ease and stagger core's lowerEffect reads (core's BUILD_EFFECTS). */
const EASED_EFFECTS: readonly unknown[] = ['in', 'out'];

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const seconds = (v: number): number => clamp(v, 0, MAX_SECONDS);
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const fields = (row: BuildRow): Record<string, unknown> =>
  (typeof row.step === 'object' && row.step !== null ? row.step as Record<string, unknown> : {});

/** Each param's control, showing the value core's expander plays (resolveParam): clamped, or the default. */
function paramControl(key: string, def: ParamDef, value: unknown): ParamControl {
  const label = def.label ?? key;
  if (def.type === 'number') return { kind: 'number', key, label, value: clamp(num(value, def.default), def.min ?? -Infinity, def.max ?? Infinity) };
  if (def.type === 'color') return { kind: 'color', key, label, value: isColour(value) ? value : def.default };
  const known = typeof value === 'string' && Object.hasOwn(def.values, value);
  return { kind: 'enum', key, label, value: known ? value : def.default, options: Object.keys(def.values) };
}

/** A menu's choices, with the current value added when it is not one, so choosing any item commits. */
const withCurrent = (choices: readonly [string, string][], value: string): [string, string][] =>
  (choices.some(([v]) => v === value) ? [...choices] : [...choices, [value, value]]);
export const startChoices = (start: string): [string, string][] => withCurrent(STARTS, start);
export const easeChoices = (ease: string | null): [string, string][] =>
  withCurrent([['', 'Default'], ...EASES.map((e): [string, string] => [e, e])], ease ?? '');

/** A typed colour as a param value: blank removes it (the default applies), and a value core would
 *  replace with the default is refused (undefined). */
export function colourValue(text: string): string | null | undefined {
  const value = text.trim();
  if (value === '') return null;
  return isColour(value) ? value : undefined;
}

export function optionsView(row: BuildRow, preset: Preset | null): OptionsView {
  const step = fields(row);
  const values = typeof step.params === 'object' && step.params !== null ? step.params as Record<string, unknown> : {};
  const fallbackDur = preset?.dur ?? EFFECT_DURS[String(step.effect)] ?? 1;
  const timed = !INSTANT_EFFECTS.includes(step.effect);
  const eased = EASED_EFFECTS.includes(step.effect);
  return {
    start: step.start === undefined ? 'beat' : String(step.start),
    delay: num(step.t, 0),
    duration: num(step.dur, fallbackDur),
    ease: eased && typeof step.ease === 'string' ? step.ease : null,
    timed,
    eased,
    repeat: null,
    stagger: eased ? num(step.stagger, 0) : null,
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
