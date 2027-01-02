// The current beat and hold the inspector edits (TalkWindowModel+Editing.swift): the hold the
// canvas is at, its beat in talk.json, and the beat's hold relative to its start. Pure.
import { InspectorFormat, type SpineBeat, type SpineChapter } from '@sage/app-core/inspector';
import { CONTEXT_ID_RE } from '@sage/app-core/claude-protocol';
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

/**
 * How Claude's last turn touched an element. The wire only says who made the element (its data-made
 * value), not whether this turn created it, so 'claudeMade' means the turn changed an element Claude made.
 */
export type TurnChangeKind = 'claudeMade' | 'changed';

export interface TurnNote {
  turn: number;
  kind: TurnChangeKind;
  beat?: string;
  text: string;
  /** What claude.askAbout can carry: the id and beat only when they pass its checks. */
  ask: { id?: string; beat?: string };
}

/** claude.askAbout's limit on a beat name (commands/common.ts `id`). */
const MAX_ASK_NAME = 512;
const askableBeat = (beat: string | undefined): string | undefined =>
  beat !== undefined && beat.length > 0 && beat.length <= MAX_ASK_NAME ? beat : undefined;
const askableId = (id: string): boolean => id.length <= MAX_ASK_NAME && CONTEXT_ID_RE.test(id) && !id.startsWith('#');

/** True when the element's beat lives in a scene file a partial revert already restored. */
function isReverted(turn: LastTurnView, beat: string | undefined, spine: readonly SpineChapter[] | null): boolean {
  if (beat === undefined || turn.reverted.length === 0) return false;
  const scene = spine?.find((c) => c.id === beat.split('.')[0])?.scene;
  return scene !== undefined && turn.reverted.includes(scene);
}

/** The inspector's note on an element Claude's turn under review changed; none once it is accepted or reverted. */
export function turnNote(turn: LastTurnView | null, id: string, spine: readonly SpineChapter[] | null = null): TurnNote | undefined {
  if (turn?.status !== 'review') return undefined;
  const el = turn.elements.find((e) => e.id === id);
  if (!el || isReverted(turn, el.beat, spine)) return undefined;
  const beat = askableBeat(el.beat);
  const kind: TurnChangeKind = el.made === 'claude' ? 'claudeMade' : 'changed';
  const where = beat === undefined ? '' : ` in ${beat}`;
  const text = kind === 'claudeMade'
    ? `Claude changed this element it made${where === '' ? '' : `,${where},`} in its last turn.`
    : `Claude changed this element${where} in its last turn.`;
  const ask = { ...(askableId(id) ? { id } : {}), ...(beat !== undefined ? { beat } : {}) };
  return { turn: turn.turn, kind, ...(beat !== undefined ? { beat } : {}), text, ask };
}
