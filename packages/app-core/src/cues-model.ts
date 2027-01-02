// Converting a literal JS entrance or exit (B.in, B.out, B.show, B.hide) to a talk.json build
// step and back. Each conversion is one batch, so it is one undo step. Builds run after the beat
// JS, so a later JS site on the same target would now run before the moved cue: conversionBlocker
// refuses that case.
import type { EditArgs, EditOp } from './edit-protocol.ts';

type CueKey = EditArgs<'deleteCue'>['key'];
type NewCue = EditArgs<'insertCue'>['cue'];
export type BuildStep = NonNullable<EditArgs<'setBuilds'>['builds']>[number];
export type CueOptValue = number | string | boolean | null;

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
  return { sel, effect: method, t: cue.t, start: 'beat', ...Object.fromEntries(kept) };
}

/** The cue for an effect step that starts at the beat, or null (a preset, with or after, repeat, params). */
export function stepToCue(step: BuildStep): NewCue | null {
  const { effect, t, start, dur } = step;
  if (typeof effect !== 'string' || !isConvertible(effect) || typeof t !== 'number') return null;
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

/** Why the cue cannot move into the builds, or null when it can. rows are the beat's sites. */
export function conversionBlocker(cue: CueRow, rows: readonly CueRow[]): string | null {
  if (cue.lock !== null) return `this cue is locked (${cue.lock})`;
  if (!cueToStep(cue)) return `this ${cue.key.method} cue has options a build step cannot express`;
  const own = selectors(cue.key.sel);
  const hit = rows.find((r) => r.start > cue.start && selectors(r.key.sel).some((s) => own.includes(s)));
  if (!hit) return null;
  return `a later ${hit.key.method} on ${cue.key.sel} in this beat would run before the build (${hit.key.text})`;
}

/** Moves the cue into the beat's builds: batch[deleteCue, setBuilds(builds + step)]. Throws when blocked. */
export function cueToBuildOp(ref: string, cue: CueRow, rows: readonly CueRow[], builds: readonly BuildStep[]): EditOp {
  const blocker = conversionBlocker(cue, rows);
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
  const left = builds.filter((_, i) => i !== index);
  return { op: 'batch', args: { title: 'Move to Beat Script', ops: [
    { op: 'setBuilds', args: { ref, builds: left.length ? left : null } },
    { op: 'insertCue', args: { ref, cue } },
  ] } };
}
