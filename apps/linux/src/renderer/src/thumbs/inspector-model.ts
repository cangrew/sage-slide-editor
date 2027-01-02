// The current beat and hold the inspector edits (TalkWindowModel+Editing.swift): the hold the
// canvas is at, its beat in talk.json, and the beat's hold relative to its start. Pure.
import { InspectorFormat, SpineSnapshot, type SpineBeat, type SpineChapter } from '@sage/app-core/inspector';
import type { Hold } from '@sage/app-core/talk-folder';
import type { LastTurnView } from '../../../shared/state/claude.ts';

export interface CurrentBeat {
  ref: string;
  chapter: SpineChapter;
  index: number;
  beat: SpineBeat;
}

/** The hold the canvas is at. */
export function currentHold(holds: readonly Hold[], selected: number | null): Hold | undefined {
  return selected === null ? undefined : holds.find((h) => h.index === selected);
}

/** A beat by `chapter.beat` ref (SpineSnapshot.locate over published chapters). */
export function locateBeat(spine: readonly SpineChapter[] | null, ref: string): CurrentBeat | undefined {
  const dot = ref.indexOf('.');
  if (!spine || dot === -1) return undefined;
  const chapter = spine.find((c) => c.id === ref.slice(0, dot));
  const id = ref.slice(dot + 1);
  const index = chapter?.beats.findIndex((b) => b.id === id) ?? -1;
  return chapter && index !== -1 ? { ref, chapter, index, beat: chapter.beats[index]! } : undefined;
}

export function currentBeat(holds: readonly Hold[], selected: number | null, spine: readonly SpineChapter[] | null): CurrentBeat | undefined {
  const ref = currentHold(holds, selected)?.beat;
  return ref ? locateBeat(spine, ref) : undefined;
}

/** The beat's hold relative to its start: explicit from talk.json, else as laid out (Auto). */
export function currentRelativeHold(holds: readonly Hold[], selected: number | null, spine: readonly SpineChapter[] | null): { value: number; auto: boolean } | undefined {
  const h = currentHold(holds, selected);
  if (!h) return undefined;
  const explicit = currentBeat(holds, selected, spine)?.beat.hold;
  if (explicit !== undefined) return { value: explicit, auto: false };
  const laidOut = InspectorFormat.relativeHolds(holds)[h.index];
  return laidOut === undefined ? undefined : { value: laidOut, auto: true };
}

/** The nudge buttons' deltas and labels ("-0.5", "+0.1"). */
export const HOLD_NUDGES = [-0.5, -0.1, 0.1, 0.5] as const;
export const nudgeLabel = (d: number): string => (d > 0 ? `+${InspectorFormat.number(d)}` : InspectorFormat.number(d));

/** "Manrope" from `"Manrope", system-ui, sans-serif` (FontButton.primaryFamily). */
export function primaryFamily(css: string): string {
  const first = css.split(',')[0] ?? css;
  const name = first.replace(/^[\s"']+|[\s"']+$/g, '');
  return name === '' ? 'Font' : name;
}

/** Who last changed a beat, for the navigator's dot: Claude's turn under review, else a change outside the app. */
export type BeatChange = 'claude' | 'other';

/** The beats Claude's turn under review still changes: a per-file revert drops the beats only
 *  reverted files touched, unless talk.json (which can touch any beat) is still unreverted. */
export function claudeBeats(lastTurn: LastTurnView | null, spine: readonly SpineChapter[] | null): ReadonlySet<string> {
  if (lastTurn?.status !== 'review') return new Set();
  const left = lastTurn.files.filter((f) => !lastTurn.reverted.includes(f));
  if (!spine || lastTurn.reverted.length === 0 || left.includes('talk.json')) return new Set(lastTurn.beats);
  const snapshot = new SpineSnapshot(spine);
  const undone = snapshot.beatsTouching(lastTurn.reverted), kept = snapshot.beatsTouching(left);
  return new Set(lastTurn.beats.filter((b) => kept.has(b) || !undone.has(b)));
}

/** Claude's mark wins over the outside one; an accepted or reverted turn marks nothing. */
export function beatChange(beat: string | undefined, claude: ReadonlySet<string>, other: ReadonlySet<string>): BeatChange | undefined {
  if (beat === undefined) return undefined;
  if (claude.has(beat)) return 'claude';
  return other.has(beat) ? 'other' : undefined;
}
