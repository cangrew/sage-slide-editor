// The Animation pane's model of JS motion rows (Direct Building E5b): the edit ops a row commits
// (setCue and deleteCue, each carrying the row's CueKey so the sidecar refuses a stale row with
// cue-stale), the text that explains a locked row, the context Ask Claude gets about it, and the
// option fields a row's popover lists.
// OPTION_DEFAULTS and EFFECT_FAMILIES mirror packages/core/src/cues.ts; test/cues-model.test.ts
// keeps them in step.

import type { Cue } from './cues-protocol.ts';
import { FORBIDDEN_KEYS, type EditArgs, type EditOp } from './edit-protocol.ts';

type CueLock = NonNullable<Cue['lock']>;
type CueKey = NonNullable<Cue['key']>;
export type CueOptValue = Cue['opts'][string];
type CueSet = EditArgs<'setCue'>['set'];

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

const ranTimes = (cue: Cue): string => (cue.count > 1 ? ` (it ran ${cue.count} times)` : '');

// Why a locked cue is locked, phrased to follow "is locked: " in the Ask Claude draft.
const ASK_REASONS: Record<CueLock, (cue: Cue) => string> = {
  loop: (cue) => `it runs inside a loop${ranTimes(cue)}`,
  conditional: () => 'it runs only under a condition',
  helper: (cue) => `the helper ${cue.method} makes it${ranTimes(cue)}`,
  absolute: () => 'it uses talk time, not beat time',
  computed: () => 'it uses a computed value',
  unparsed: () => 'the editor cannot read its call',
};

/** The reason Ask Claude gives for a locked cue, or null for an unlocked one. */
export function cueAskText(cue: Cue): string | null {
  return cue.lock === null ? null : ASK_REASONS[cue.lock](cue);
}

/** The cue context of claude.askAbout: beat, method, target, lock reason and file:line. */
export interface CueAsk { beat: string; method: string; sel: string; reason?: string; file?: string; line?: number }

/** The askAbout cue bounds (apps/linux commands/claude.ts): method, sel and beat, then reason. */
export const ASK_FIELD_MAX = 512;
export const ASK_REASON_MAX = 1000;

/** Elides text past max chars (an inline helper's callee is its whole source). */
const clip = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);

/** Where the cue is: its first call's file:line, else (it never ran) the motion file alone. */
function askLoc(cue: Cue): Pick<CueAsk, 'file' | 'line'> {
  if (cue.loc) return { file: cue.loc.file, line: cue.loc.line };
  return cue.file ? { file: cue.file } : {};
}

/** The claude.askAbout cue context for a row; a helper row (or an empty sel) names its first target. */
export function cueAskContext(cue: Cue): CueAsk {
  const reason = cueAskText(cue);
  return {
    beat: clip(cue.beat, ASK_FIELD_MAX),
    method: clip(cue.method, ASK_FIELD_MAX),
    sel: clip(cue.sel || cue.targets[0] || cue.method, ASK_FIELD_MAX),
    ...(reason !== null ? { reason: clip(reason, ASK_REASON_MAX) } : {}),
    ...askLoc(cue),
  };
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
