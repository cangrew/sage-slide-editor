// The current beat and hold the inspector edits (TalkWindowModel+Editing.swift): the hold the
// canvas is at, its beat in talk.json, and the beat's hold relative to its start. Pure.
import { InspectorFormat, type SpineBeat, type SpineChapter } from '@sage/app-core/inspector';
import type { Hold } from '@sage/app-core/talk-folder';
import type { EditingState } from '../../../shared/state.ts';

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

/** The most degrees the Rotation field writes either way (core's rotate range). */
export const ROTATION_LIMIT = 360;

/**
 * Degrees for setStyle rotate from the Rotation field: clamped to +-360 and rounded to
 * hundredths; null (clear the key) when that is 0, undefined when not a finite number.
 */
export function rotationValue(v: number): number | null | undefined {
  if (!Number.isFinite(v)) return undefined;
  const r = Math.round(Math.min(ROTATION_LIMIT, Math.max(-ROTATION_LIMIT, v)) * 100) / 100;
  return r === 0 ? null : r;
}

/** What the Rotation field shows after a commit: the degrees written (0 for a cleared key), so 720 reads 360. */
export const normalizeRotation = (v: number): number => rotationValue(v) ?? 0;

/**
 * The Rotation field shows only when the canvas handle would (canvas.js, editing-controller.canRotate):
 * one selected object the canvas says may turn (never an x-arrow, an SVG part, a drawing scope or
 * node mode), no multi-selection and no text being typed in.
 */
export const showRotation = (e: Pick<EditingState, 'selection' | 'multi' | 'textEditing'>): boolean =>
  e.selection?.rotatable === true && e.multi.length === 0 && e.textEditing === null;
