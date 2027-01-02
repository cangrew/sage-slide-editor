// The current beat and hold the inspector edits (TalkWindowModel+Editing.swift): the hold the
// canvas is at, its beat in talk.json, and the beat's hold relative to its start. Pure.
import { InspectorFormat, SpineSnapshot, type SpineBeat, type SpineChapter } from '@sage/app-core/inspector';
import { entranceOf, exitOf, rowsForElement, type Builds, type KnownPresets } from '@sage/app-core/animation-model';
import type { Cue, CuesResult } from '@sage/app-core/cues-protocol';
import type { Hold } from '@sage/app-core/talk-folder';
import type { CanvasPaint } from '@sage/app-core/inspector-canvas';
import type { ElementBuild } from '@sage/app-core/build-protocol';
import { styleTitle, type EditOp } from '@sage/app-core/edit-protocol';
import { isJsEntranceExit, JS_ENTRANCES, JS_EXITS, jsKind, jsRowsFor, lockFor } from '../../../shared/motion-lock.ts';
import type { MotionState } from '../../../shared/state/motion.ts';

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

// Fill & Border.

export interface ThemeToken {
  /** The custom property, "--a1". */
  name: string;
  /** What setStyle writes, "var(--a1)", so the colour follows the theme and dark passages. */
  value: string;
}

/** The talk.css colour tokens offered as swatches (:root, flipped by .dk). */
export const THEME_TOKENS: readonly ThemeToken[] = ['--panel', '--bg', '--ink', '--ink-2', '--ink-3', '--line', '--a1', '--a2', '--a3']
  .map((name) => ({ name, value: `var(${name})` }));

/** The token a CSS value names ("var(--a1)"), if it is one of THEME_TOKENS. */
export function tokenOf(value: string): ThemeToken | undefined {
  const m = /^\s*var\(\s*(--[\w-]+)\s*\)\s*$/.exec(value);
  return m ? THEME_TOKENS.find((t) => t.name === m[1]) : undefined;
}

export const BORDER_STYLES = ['none', 'solid', 'dashed', 'dotted'] as const;
export type BorderStyle = (typeof BORDER_STYLES)[number];

/** The section's values; null clears the inline property (radius null: elliptical corners). */
export interface FillBorder {
  fill: string | null;
  borderWidth: number | null;
  borderStyle: BorderStyle | null;
  borderColor: string | null;
  radius: number | null;
  opacity: number | null;
}

/** The setStyle keys Fill & Border writes (A2.4's style keys). */
export interface FillBorderStyleArgs {
  background?: string | null;
  borderWidth?: number | null;
  borderStyle?: string | null;
  borderColor?: string | null;
  borderRadius?: number | null;
  opacity?: number | null;
}

const STYLE_KEY = {
  fill: 'background', borderWidth: 'borderWidth', borderStyle: 'borderStyle', borderColor: 'borderColor', radius: 'borderRadius', opacity: 'opacity',
} as const satisfies Record<keyof FillBorder, keyof FillBorderStyleArgs>;
const FIELDS = Object.keys(STYLE_KEY) as (keyof FillBorder)[];

/** The setStyle args for a change: only the fields it names. */
export function fillBorderStyle(change: Partial<FillBorder>): FillBorderStyleArgs {
  return Object.fromEntries(FIELDS.filter((f) => change[f] !== undefined).map((f) => [STYLE_KEY[f], change[f]])) as FillBorderStyleArgs;
}

/** The edit for a change to `ids`: one setStyle, or a batch titled like one so it undoes as one step. */
export function fillBorderOp(ids: readonly string[], change: Partial<FillBorder>): EditOp | undefined {
  const style = fillBorderStyle(change);
  const ops = ids.map((id) => ({ op: 'setStyle' as const, args: { id, style } }));
  if (ops.length <= 1) return ops[0];
  return { op: 'batch', args: { title: styleTitle(style), ops } };
}

/** Whether a computed border-style draws no border (its computed width then reads 0). */
export const isBorderless = (computedStyle: string): boolean => computedStyle === 'none' || computedStyle === 'hidden';

/**
 * A border width or colour shows nothing while the style is none, so such a commit also sets solid.
 * `computedStyle` is the canvas's raw border-style: a double or groove border is visible though
 * the section cannot offer it.
 */
export function withVisibleBorder(computedStyle: string, change: Partial<FillBorder>): Partial<FillBorder> {
  const hidden = isBorderless(computedStyle);
  const shown = (change.borderWidth ?? 0) > 0 || change.borderColor != null;
  return hidden && shown && change.borderStyle === undefined ? { ...change, borderStyle: 'solid' } : change;
}

const isBorderStyle = (v: unknown): v is BorderStyle => (BORDER_STYLES as readonly unknown[]).includes(v);

/** Whether a setStyle value fits the field's type (null clears it). */
const FITS: Record<keyof FillBorder, (v: unknown) => boolean> = {
  fill: (v) => typeof v === 'string', borderColor: (v) => typeof v === 'string', borderStyle: isBorderStyle,
  borderWidth: (v) => typeof v === 'number', radius: (v) => typeof v === 'number', opacity: (v) => typeof v === 'number',
};

/** The fields setStyle args set; other style keys, and values of the wrong type, are ignored. */
export function fillBorderFromStyle(style: Readonly<Record<string, unknown>>): Partial<FillBorder> {
  const fits = (f: keyof FillBorder): boolean => style[STYLE_KEY[f]] === null || FITS[f](style[STYLE_KEY[f]]);
  return Object.fromEntries(FIELDS.filter(fits).map((f) => [f, style[STYLE_KEY[f]]])) as Partial<FillBorder>;
}

/** The section's values from the canvas's computed paint; a style it cannot offer reads as none. */
export function fillBorderFromPaint(paint: CanvasPaint): FillBorder {
  return {
    fill: paint.fill, borderWidth: paint.borderWidth, borderStyle: isBorderStyle(paint.borderStyle) ? paint.borderStyle : 'none',
    borderColor: paint.borderColor, radius: paint.radius, opacity: paint.opacity,
  };
}

/**
 * Whether the element's own open tag carries data-a, in any case as HTML attribute names are.
 * The tag ends at the first '>' outside a quoted value, and quoted values are blanked so text
 * inside them is not read as an attribute.
 */
const openTagOf = (html: string): string => /^<(?:[^>"']|"[^"]*"|'[^']*')*/.exec(html)?.[0] ?? '';

function hasDataA(html: string): boolean {
  return /\sdata-a(?=[\s=/]|$)/i.test(openTagOf(html).replace(/"[^"]*"|'[^']*'/g, '""'));
}

/**
 * The theme token the element's own inline style fills with, if any. The canvas reports the
 * computed colour ('#3b82f6'), so the applied token is read from the source instead.
 */
export function inlineFillToken(html: string): ThemeToken | undefined {
  const attrs = [...openTagOf(html).matchAll(/\s([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)];
  const style = attrs.find((a) => a[1]?.toLowerCase() === 'style');
  const decls = (style?.[2] ?? style?.[3] ?? style?.[4] ?? '').split(';').map((d) => d.split(':'));
  const fill = decls.filter(([k]) => /^\s*background(?:-color)?\s*$/i.test(k ?? '')).at(-1);
  return fill ? tokenOf(fill.slice(1).join(':')) : undefined;
}

/** The build effects that reveal the element they name (packages/core record.ts: 'entrance'). */
const ENTRANCES = new Set(['in', 'show', 'words']);

/**
 * Whether the opacity control may be offered. An element with data-a starts hidden by
 * `.stage [data-a]{opacity:0}` (talk.css); an inline opacity beats that rule and would show the
 * element before its entrance, so it needs a build step that brings the element itself in.
 */
export function opacityAllowed(info: { id: string; html: string }, builds: readonly ElementBuild[]): boolean {
  if (!hasDataA(info.html)) return true;
  const own = `#${info.id}`;
  return builds.some((b) => ENTRANCES.has(String(b.step.effect)) && b.step.sel.split(',').some((s) => s.trim() === own));
}

/** What a number field commits for `text`: nothing when unparsed, below `min` or unchanged (a null value has no number yet, so any counts). */
export function numberToCommit(text: string, value: number | null, min = -Infinity): number | undefined {
  const v = InspectorFormat.parse(text);
  if (v === undefined || v < min) return undefined;
  return value === null || Math.abs(v - value) > 1e-9 ? v : undefined;
}

/**
 * Commits that land in the order they were made: `later` waits until calls stop for `ms` (a drag
 * is one undo step), and `now` and `flush` fire a waiting commit first, so a stale colour cannot
 * land after a later swatch click.
 */
export function commitQueue(ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: (() => void) | null = null;
  const flush = (): void => { clearTimeout(timer); const fire = pending; pending = null; fire?.(); };
  return {
    flush,
    now: (fire: () => void): void => { flush(); fire(); },
    later: (fire: () => void): void => { clearTimeout(timer); pending = fire; timer = setTimeout(flush, ms); },
  };
}

// Timing.

/** The step an element appears or leaves with. */
export interface TimingSideView {
  beat: string;
  /** The step's own t, or null when it has none: from the beat start, or from the previous step when `relative`. */
  t: number | null;
  /** The step starts 'with' or 'after' the previous one, so t does not count from the beat start. */
  relative: boolean;
  preset: string | null;
  label: string;
}

export interface TimingModel {
  appears: TimingSideView | null;
  leaves: TimingSideView | null;
  /** The element's animation rows (build steps; JS rows join with the motion lock). */
  count: number;
  /** A step of the element names a preset the catalog does not know, so its kind is unknown. */
  unknown: boolean;
  /** build.timing refuses to create this side's step while a step of unknown kind exists. */
  appearsLocked: boolean;
  leavesLocked: boolean;
  /** Every beat, in talk order, for the beat pickers. */
  beats: { ref: string; label: string }[];
}

const NO_CUES: CuesResult = { cues: [], digests: {} };
type Finder = (builds: Builds, sel: string, known: KnownPresets) => number;

/** Where element `id` appears and leaves: its first entrance and exit step in talk order. */
export function timingModel(chapters: readonly SpineChapter[] | null, id: string, known: KnownPresets): TimingModel {
  if (!chapters) return { appears: null, leaves: null, count: 0, unknown: false, appearsLocked: false, leavesLocked: false, beats: [] };
  const spine = new SpineSnapshot(chapters);
  const rows = rowsForElement(spine, NO_CUES, id, known);
  const side = (of: Finder): TimingSideView | null => {
    for (const ref of spine.refs) {
      const index = of(spine.locate(ref)?.beat.builds ?? [], `#${id}`, known);
      const row = rows.find((r) => r.origin === 'build' && r.beat === ref && r.index === index);
      if (row?.origin !== 'build') continue;
      const { t, start } = row.step as { t?: unknown; start?: unknown };
      const relative = start === 'with' || start === 'after';
      return { beat: ref, t: typeof t === 'number' ? t : null, relative, preset: row.preset ?? null, label: row.label };
    }
    return null;
  };
  const beats = chapters.flatMap((c) => c.beats.map((b) => ({ ref: `${c.id}.${b.id}`, label: `${c.label}: ${b.label}` })));
  const unknown = rows.some((r) => r.origin === 'build' && r.unknownPreset);
  const appears = side(entranceOf);
  const leaves = side(exitOf);
  return { appears, leaves, count: rows.length, unknown, appearsLocked: unknown && !appears, leavesLocked: unknown && !leaves, beats };
}

/** Mirrors setTiming's clamp (app-core MAX_SECONDS): the largest t a step may carry. */
const MAX_DELAY = 60;

/** The delay to write for a typed value, clamped as main clamps it, or null when that changes nothing. */
export function delayToCommit(current: number | null, typed: number): number | null {
  if (!Number.isFinite(typed)) return null;
  const t = Math.min(MAX_DELAY, Math.max(0, typed));
  return t === (current ?? 0) ? null : t;
}

/** Why a side of Timing is locked: the catalog is still loading or failed, or it does not know a preset. */
export function timingLockHint(animations: { loading: boolean; status: string | null }): string {
  if (animations.loading) return 'Loading presets; timing can be edited once they load.';
  if (animations.status) return `The presets did not load (${animations.status}); reload them to edit timing.`;
  return 'A step of this element uses a preset the catalog does not know, so this timing cannot be set here.';
}

// The motion lock lives in shared code, so main refuses build.timing on the same answer.
export { askAboutCue, lockFor, type MotionAsk, type MotionLock } from '../../../shared/motion-lock.ts';

/** The element's JS entrance and exit as Timing shows them (E5.6). */
export interface JsTiming {
  /** The first literal JS entrance and exit naming only this element, edited inline through CueRow. */
  appears: Cue | null;
  leaves: Cue | null;
  /** Another JS row brings the element in or out (a helper, loop, shared or other locked call): A9.5's lock stays. */
  locked: boolean;
  /** The first such row, which Ask Claude names; null when none (or the rows are unknown). */
  lockedRow: Cue | null;
}

/** Which of element `id`'s JS entrance and exit rows Timing edits inline, and whether one stays locked. */
export function jsTiming(id: string, motion: Pick<MotionState, 'cues' | 'loaded' | 'error'>): JsTiming {
  const lock = lockFor(id, motion);
  if (lock.unknown || !lock.timing) return { appears: null, leaves: null, locked: lock.unknown, lockedRow: null };
  const rows = jsRowsFor(id, motion.cues);
  // A group selector is not edited from one element's Timing: the edit would change every element it names.
  const literal = (kinds: ReadonlySet<string>) =>
    rows.find((c) => kinds.has(jsKind(c)) && c.lock === null && c.key !== undefined && c.sel === `#${id}`) ?? null;
  const appears = literal(JS_ENTRANCES);
  const leaves = literal(JS_EXITS);
  const lockedRow = rows.find((c) => isJsEntranceExit(c) && c !== appears && c !== leaves) ?? null;
  return { appears, leaves, locked: lockedRow !== null, lockedRow };
}
