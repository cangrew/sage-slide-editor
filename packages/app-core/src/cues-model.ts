// The Animation pane's model of JS motion rows (Direct Building E5b): the edit ops a row commits
// (setCue and deleteCue, each carrying the row's CueKey so the sidecar refuses a stale row with
// cue-stale), the text that explains a locked row, and the option fields a row's popover lists.
// OPTION_DEFAULTS and EFFECT_FAMILIES mirror packages/core/src/cues.ts; test/cues-model.test.ts
// keeps them in step.
//
// Converting a literal JS entrance or exit (B.in, B.out, B.show, B.hide) to a talk.json build
// step and back. Each conversion is one batch, so it is one undo step. Builds run after the beat
// JS and a new cue is appended to the beat script, so a same-target JS site or build step whose
// order would flip refuses the move. Only distinct plain ids count as different targets.

import type { Cue } from './cues-protocol.ts';
import { FORBIDDEN_KEYS, type EditArgs, type EditOp } from './edit-protocol.ts';

type CueLock = NonNullable<Cue['lock']>;
type CueKey = NonNullable<Cue['key']>;
export type CueOptValue = Cue['opts'][string];
type CueSet = EditArgs<'setCue'>['set'];

type NewCue = EditArgs<'insertCue'>['cue'];
export type BuildStep = NonNullable<EditArgs<'setBuilds'>['builds']>[number];

/** Each method's option keys, in engine order, with their defaults (null: not a literal). */
export const OPTION_DEFAULTS: Readonly<Record<string, Readonly<Record<string, CueOptValue>>>> = {
  anim: { ease: 'out', stagger: 0 },
  in: { dur: 1, y: 40, x: 0, scale: 1, blur: 12, stagger: 0, ease: 'out', op: 1 },
  out: { dur: 0.6, y: -30, x: 0, scale: 1, blur: 10, stagger: 0, ease: 'inOut' },
  show: { op: 1 },
  hide: {},
  tween: {},
  count: { from: 0, format: null },
  type: { cursor: false },
  words: { stagger: 0.09, dur: 0.9, y: 30, blur: 8 },
  draw: {},
};

/** Methods sharing a call shape, so a cue may swap between members of one family. */
export const EFFECT_FAMILIES: readonly (readonly string[])[] = [['in', 'out', 'words'], ['show', 'hide']];

const LOCK_LABELS: Record<CueLock, string> = {
  loop: 'Runs in a loop',
  conditional: 'Runs only under a condition',
  helper: 'Made by a helper function',
  absolute: 'Uses talk time, not beat time',
  computed: 'Uses a computed value',
  unparsed: 'Not a call the editor can read',
};

/** Why a locked row cannot be edited inline. */
export function lockLabel(lock: CueLock): string {
  return LOCK_LABELS[lock];
}

/** A locked row's reason with its file:line, or null for an unlocked row. */
export function lockText(cue: Cue): string | null {
  if (cue.lock === null) return null;
  const reason = lockLabel(cue.lock);
  return cue.loc ? `${reason} · ${cue.loc.file}:${cue.loc.line}` : reason;
}

/** The row's CueKey, the text guard the sidecar checks; build rows have none. */
function guard(cue: Cue): CueKey {
  if (cue.origin !== 'js' || cue.key === undefined) {
    throw new Error(`the ${cue.method} row of ${cue.beat} is a build step, not a JS cue`);
  }
  return cue.key;
}

function finite(name: string, v: number): number {
  if (!Number.isFinite(v)) throw new Error(`${name} must be a finite number, got ${v}`);
  return v;
}

const setCue = (cue: Cue, set: CueSet): EditOp => ({ op: 'setCue', args: { ref: cue.beat, key: guard(cue), set } });

/** Moves the cue's start (beat seconds). */
export const retime = (cue: Cue, t: number): EditOp => setCue(cue, { t: finite('t', t) });

/** Changes the cue's duration (a positional dur or the dur option; the sidecar picks). */
export const setDur = (cue: Cue, dur: number): EditOp => setCue(cue, { dur: finite('dur', dur) });

const OPT_NAME = /^[A-Za-z_$][\w$]*$/;

/** Sets one option key; null removes it. A NaN would serialize as null, so numbers must be finite. */
export function setOpt(cue: Cue, name: string, value: CueOptValue): EditOp {
  if (!OPT_NAME.test(name) || FORBIDDEN_KEYS.includes(name)) throw new Error(`${JSON.stringify(name)} is not an option name`);
  const v = typeof value === 'number' ? finite(name, value) : value;
  return setCue(cue, { opts: { [name]: v } });
}

/** Swaps the cue's method within its effect family (in, out, words; show, hide). */
export function swapEffect(cue: Cue, method: string): EditOp {
  const from = guard(cue).method;
  if (!EFFECT_FAMILIES.some((f) => f.includes(from) && f.includes(method))) {
    throw new Error(`${from} cannot become ${method}`);
  }
  return setCue(cue, { method });
}

/** Deletes the cue's call. */
export const removeCue = (cue: Cue): EditOp => ({ op: 'deleteCue', args: { ref: cue.beat, key: guard(cue) } });

export interface OptionField { name: string; placeholder: CueOptValue }

/** The option keys a row's popover lists, with their defaults as placeholders; dur has its own field. */
export function optionFields(method: string): OptionField[] {
  if (!Object.hasOwn(OPTION_DEFAULTS, method)) return [];
  return Object.entries(OPTION_DEFAULTS[method]!)
    .filter(([name]) => name !== 'dur')
    .map(([name, placeholder]) => ({ name, placeholder }));
}

/** One motion site of a beat as talk.cues reports it (core StaticCue). */
export interface CueRow {
  key: CueKey;
  /** The call's offset in its file, so source order says which site runs later. */
  start: number;
  lock: string | null;
  t: number | null;
  dur: number | null;
  opts: Readonly<Record<string, CueOptValue>>;
}

/** Each convertible method and the option keys its build effect reads (core BUILD_EFFECTS). */
const EFFECT_KEYS: Readonly<Record<string, readonly string[]>> = {
  in: ['dur', 'x', 'y', 'scale', 'blur', 'ease', 'stagger'],
  out: ['dur', 'x', 'y', 'scale', 'blur', 'ease', 'stagger'],
  show: [],
  hide: [],
};
/** Options a build cannot write but that match it at their default value. */
const DEFAULT_ONLY: Readonly<Record<string, CueOptValue>> = { op: 1 };
/** Step keys stepToCue writes back; any other key (start aside) has no cue form. */
const STEP_OWN = new Set(['sel', 'effect', 't', 'start', 'dur']);

/** core checkBuildStep's value rules (builds.ts), so a moved step always lowers. */
const EASE_NAMES = ['out', 'inOut', 'in', 'spring', 'linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end'];
const NUM = String.raw`-?(?:\d+\.?\d*|\.\d+)`;
const EASE_FNS = [new RegExp(`^cubic-bezier\\(\\s*${NUM}(?:\\s*,\\s*${NUM}){3}\\s*\\)$`),
  /^steps\(\s*\d+\s*(?:,\s*(?:jump-start|jump-end|jump-none|jump-both|start|end)\s*)?\)$/];
const MAX_SECONDS = 60;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isSeconds = (v: unknown) => isNum(v) && v >= 0 && v <= MAX_SECONDS;
const VALID: Readonly<Record<string, (v: unknown) => boolean>> = {
  t: isSeconds, dur: isSeconds, stagger: isSeconds, x: isNum, y: isNum, scale: isNum, blur: isNum,
  ease: (v) => typeof v === 'string' && (EASE_NAMES.includes(v) || EASE_FNS.some((re) => re.test(v))),
};
const isValidStep = (step: BuildStep) => Object.entries(step).every(([k, v]) => VALID[k]?.(v) ?? true);

const isConvertible = (m: string) => Object.hasOwn(EFFECT_KEYS, m);
const fits = (method: string, k: string, v: CueOptValue) =>
  v !== null && (EFFECT_KEYS[method]!.includes(k) || DEFAULT_ONLY[k] === v);

/** The build step for a literal entrance or exit, or null when the cue has no step form. */
export function cueToStep(cue: CueRow): BuildStep | null {
  const { method, sel } = cue.key;
  if (cue.lock !== null || !isConvertible(method) || sel === null || cue.t === null) return null;
  const entries = Object.entries(cue.opts);
  if (!entries.every(([k, v]) => fits(method, k, v))) return null;
  const kept = entries.filter(([k]) => EFFECT_KEYS[method]!.includes(k));
  const step = { sel, effect: method, t: cue.t, start: 'beat', ...Object.fromEntries(kept) };
  return isValidStep(step) ? step : null;
}

/** The cue for an effect step that starts at the beat, or null (a preset, with or after, repeat, params). */
export function stepToCue(step: BuildStep): NewCue | null {
  const { effect, t, start, dur } = step;
  if (typeof effect !== 'string' || !isConvertible(effect) || typeof t !== 'number' || !isValidStep(step)) return null;
  if (start !== undefined && start !== 'beat') return null;
  const rest = Object.entries(step).filter(([k]) => !STEP_OWN.has(k));
  const opts = rest.filter(([k, v]) => EFFECT_KEYS[effect]!.includes(k) && ['number', 'string', 'boolean'].includes(typeof v));
  if (opts.length !== rest.length || (dur !== undefined && typeof dur !== 'number')) return null;
  return {
    method: effect, sel: step.sel, t,
    ...(typeof dur === 'number' && effect !== 'show' && effect !== 'hide' ? { dur } : {}),
    ...(opts.length ? { opts: Object.fromEntries(opts) as Record<string, number | string | boolean> } : {}),
  };
}

const selectors = (sel: string | null) => (sel ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const PLAIN_ID = /^#[\w-]+$/;
/** Whether two selector lists may match one element; a naive split piece that is not a plain id always may. */
const overlaps = (a: string | null, b: string | null) =>
  selectors(a).some((x) => selectors(b).some((y) => x === y || !PLAIN_ID.test(x) || !PLAIN_ID.test(y)));

const AFTER_JS = 'the first build step starts after the beat script, so moving a cue would shift it';

/** Why the cue cannot move into the builds, or null when it can. rows are the beat's sites. */
export function conversionBlocker(cue: CueRow, rows: readonly CueRow[], builds: readonly BuildStep[]): string | null {
  if (cue.lock !== null) return `this cue is locked (${cue.lock})`;
  if (!cueToStep(cue)) return `this ${cue.key.method} cue has options a build step cannot express`;
  // A first after step anchors to the beat script's end, which this cue may set.
  if (builds[0]?.start === 'after') return AFTER_JS;
  const built = builds.findIndex((b) => overlaps(b.sel, cue.key.sel));
  if (built >= 0) return `build step ${built} on ${builds[built]!.sel} would start before the moved cue`;
  const later = rows.filter((r) => r.start > cue.start);
  const computed = later.find((r) => r.key.sel === null && r.key.method !== 'tween');
  if (computed) return `a later ${computed.key.method} with a computed target in this beat (${computed.key.text})`;
  const hit = later.find((r) => overlaps(r.key.sel, cue.key.sel));
  if (!hit) return null;
  return `a later ${hit.key.method} on ${cue.key.sel} in this beat would run before the build (${hit.key.text})`;
}

/** Moves the cue into the beat's builds: batch[deleteCue, setBuilds(builds + step)]. Throws when blocked. */
export function cueToBuildOp(ref: string, cue: CueRow, rows: readonly CueRow[], builds: readonly BuildStep[]): EditOp {
  const blocker = conversionBlocker(cue, rows, builds);
  if (blocker) throw new Error(blocker);
  return { op: 'batch', args: { title: 'Move to Builds', ops: [
    { op: 'deleteCue', args: { ref, key: cue.key } },
    { op: 'setBuilds', args: { ref, builds: [...builds, cueToStep(cue)!] } },
  ] } };
}

/** Moves builds[index] into the beat script: batch[setBuilds(without it), insertCue]. Throws when it cannot. */
export function buildToCueOp(ref: string, builds: readonly BuildStep[], index: number): EditOp {
  const step = builds[index];
  if (!step) throw new Error(`${ref} has no build step ${index}`);
  const cue = stepToCue(step);
  if (!cue) throw new Error(`build step ${index} of ${ref} cannot be written as a beat script cue`);
  const next = builds[index + 1]?.start;
  if (next === 'with' || next === 'after') throw new Error(`build step ${index + 1} of ${ref} starts ${next} this step`);
  const clash = builds.findIndex((b, i) => i < index && overlaps(b.sel, step.sel));
  if (clash >= 0) throw new Error(`build step ${clash} of ${ref} on ${builds[clash]!.sel} would start after the moved cue`);
  const left = builds.filter((_, i) => i !== index);
  if (left[0]?.start === 'after') throw new Error(AFTER_JS);
  return { op: 'batch', args: { title: 'Move to Beat Script', ops: [
    { op: 'setBuilds', args: { ref, builds: left.length ? left : null } },
    { op: 'insertCue', args: { ref, cue } },
  ] } };
}
