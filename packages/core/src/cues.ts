// cues.ts: the cue model over the motion call sites of beats/*.js.
//
// CUE_OPTIONS mirrors the authoring methods of packages/engine/src/talk.js: each method's
// positional argument slots and their defaults, the slot of its options object, and that
// object's destructured defaults. test/cues-options.test.ts parses talk.js and keeps the two in step.

/** A literal option value; null marks a default that is not a literal (count's format). */
export type CueOptValue = number | string | boolean | null;

export interface CueOptionSpec {
  /** Positional parameter names; the options object's slot is named `opts`. */
  args: readonly string[];
  /** Defaults of positional slots, when any slot has one (tween and draw's ease). */
  argDefaults?: Readonly<Record<string, CueOptValue>>;
  /** Index of the options object, when the method takes one. */
  opts?: number;
  /** The options object's keys, in engine order, with their defaults. */
  defaults: Readonly<Record<string, CueOptValue>>;
}

export const CUE_OPTIONS: Readonly<Record<string, CueOptionSpec>> = {
  anim: { args: ['sel', 't', 'dur', 'keyframes', 'opts'], opts: 4, defaults: { ease: 'out', stagger: 0 } },
  in: {
    args: ['sel', 't', 'opts'], opts: 2,
    defaults: { dur: 1, y: 40, x: 0, scale: 1, blur: 12, stagger: 0, ease: 'out', op: 1 },
  },
  out: {
    args: ['sel', 't', 'opts'], opts: 2,
    defaults: { dur: 0.6, y: -30, x: 0, scale: 1, blur: 10, stagger: 0, ease: 'inOut' },
  },
  show: { args: ['sel', 't', 'opts'], opts: 2, defaults: { op: 1 } },
  hide: { args: ['sel', 't'], defaults: {} },
  tween: { args: ['t', 'dur', 'fn', 'ease'], argDefaults: { ease: 'out' }, defaults: {} },
  count: { args: ['sel', 't', 'dur', 'to', 'opts'], opts: 4, defaults: { from: 0, format: null } },
  type: { args: ['sel', 't', 'dur', 'opts'], opts: 3, defaults: { cursor: false } },
  words: { args: ['sel', 't', 'opts'], opts: 2, defaults: { stagger: 0.09, dur: 0.9, y: 30, blur: 8 } },
  draw: { args: ['sel', 't', 'dur', 'a', 'b', 'ease'], argDefaults: { ease: 'inOut' }, defaults: {} },
};

/** Methods sharing a call shape, so a cue may swap between members of one family. */
export const EFFECT_FAMILIES: readonly (readonly string[])[] = [['in', 'out', 'words'], ['show', 'hide']];

/** Recorded engine calls per authored call: words runs show and then in. */
export const CALLS_PER_INVOCATION: Readonly<Record<string, number>> = { words: 2 };
