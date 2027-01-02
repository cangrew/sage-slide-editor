// The motion lock (Direct Building A9.5): which of an element's controls Claude's JS owns, from the
// talk.cues rows of the motion slice. Shared, so the inspector disables the controls and the build
// feature refuses build.timing on the same answer. Pure.
import type { Cue } from '@sage/app-core/cues-protocol';
import type { CommandOf } from './commands.ts';
import type { MotionState } from './state/motion.ts';

/** What Ask Claude sends about a locked element (claude.askAbout without its type). */
export type MotionAsk = Omit<CommandOf<'claude.askAbout'>, 'type'>;

export interface MotionLock {
  /** A JS call animates the element's opacity, so an inline opacity would fight it. */
  opacity: boolean;
  /** A JS call brings the element in or takes it out, so its Timing is read-only. */
  timing: boolean;
  /** The rows are not known (not fetched yet, or the fetch failed), so both controls are locked. */
  unknown: boolean;
  /** The Ask Claude request about the call behind each lock, or null when that lock is off or unknown. */
  ask: { timing: MotionAsk | null; opacity: MotionAsk | null };
}

/** The JS calls that bring in what they name (core's in, show and words), and those that take it out. */
export const JS_ENTRANCES: ReadonlySet<string> = new Set(['in', 'show', 'words']);
export const JS_EXITS: ReadonlySet<string> = new Set(['out', 'hide']);
const JS_ENTRANCE_EXIT: ReadonlySet<string> = new Set([...JS_ENTRANCES, ...JS_EXITS]);
/** claude.askAbout's cap on a cue's method and selector. */
const ASK_TEXT_MAX = 512;

/**
 * A JS entrance or exit: a show or hide call (relative or absolute 'T.'), or a helper that fades
 * opacity. Only the method name tells: a plain anim that fades the element in locks its Opacity
 * alone, as a dim does, since a row does not say whether an anim brings its element in.
 */
export const isJsEntranceExit = (c: Cue): boolean =>
  JS_ENTRANCE_EXIT.has(jsKind(c)) || (c.lock === 'helper' && c.opacity);

/** The row's core method with the absolute 'T.' prefix dropped (T.in is an in). */
export const jsKind = (c: Cue): string => c.method.replace(/^T\./, '');

/** The ask names the element itself: a row's selector may list a whole group, past the schema's cap. */
export function askAboutCue(id: string, c: Cue): MotionAsk {
  const at = c.loc ? { file: c.loc.file, line: c.loc.line } : c.file ? { file: c.file } : {};
  const reason = c.lock ? { reason: c.lock } : {};
  const cue = { beat: c.beat, method: c.method.slice(0, ASK_TEXT_MAX), sel: `#${id}`, ...reason, ...at };
  return { id, topic: 'motion', beat: c.beat, cue };
}

/** The JS rows of element `id`, matched like rowsForElement (sel '#id' or a recorded target). */
export function jsRowsFor(id: string, cues: readonly Cue[]): Cue[] {
  const sel = `#${id}`;
  return cues.filter((c) => c.origin === 'js' && (c.sel === sel || c.targets.includes(sel)));
}

const UNKNOWN: MotionLock = { opacity: true, timing: true, unknown: true, ask: { timing: null, opacity: null } };

/**
 * Which controls Claude's JS owns for element `id`. Only JS rows lock, matched like rowsForElement
 * (sel '#id' or a recorded target): build steps, whoever made the element (data-made), stay
 * editable. It fails closed: until the rows load, and after a failed fetch, everything is locked.
 */
export function lockFor(id: string, motion: Pick<MotionState, 'cues' | 'loaded' | 'error'>): MotionLock {
  if (!motion.loaded || motion.error !== null) return UNKNOWN;
  const rows = jsRowsFor(id, motion.cues);
  const inOut = rows.find(isJsEntranceExit);
  const fades = rows.find((c) => c.opacity);
  const ask = (c: Cue | undefined) => (c ? askAboutCue(id, c) : null);
  return { opacity: fades !== undefined, timing: inOut !== undefined, unknown: false, ask: { timing: ask(inOut), opacity: ask(fades) } };
}
