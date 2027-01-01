// The current beat and hold the inspector edits (TalkWindowModel+Editing.swift): the hold the
// canvas is at, its beat in talk.json, and the beat's hold relative to its start. Pure.
import { InspectorFormat, type SpineBeat, type SpineChapter } from '@sage/app-core/inspector';
import type { Hold } from '@sage/app-core/talk-folder';
import type { CanvasPaint } from '@sage/app-core/inspector-canvas';
import type { ElementBuild } from '@sage/app-core/build-protocol';
import type { EditArgs, LeafEditOp } from '@sage/app-core/edit-protocol';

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
function hasDataA(html: string): boolean {
  const openTag = /^<(?:[^>"']|"[^"]*"|'[^']*')*/.exec(html)?.[0] ?? '';
  return /\sdata-a(?=[\s=/]|$)/i.test(openTag.replace(/"[^"]*"|'[^']*'/g, '""'));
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

// Arrow.

export type ArrowHead = NonNullable<EditArgs<'setArrow'>['head']>;
export const ARROW_HEADS: readonly ArrowHead[] = ['none', 'end', 'both'];
export const ARROW_WIDTH = { min: 1, max: 24 } as const;

interface Point { x: number; y: number }

/** An x-arrow's values, in stage px: what setArrow needs to keep it where it is. */
export interface ArrowValues { from: Point; to: Point; head: ArrowHead; width: number; color: string }

const N = '(-?[\\d.]+)';
const SHAFT = new RegExp(`^<line class="shaft" x1="${N}" y1="${N}" x2="${N}" y2="${N}" stroke="currentColor" stroke-width="${N}" stroke-linecap="round"/>`);
const HEAD = new RegExp(`^<path class="head" d="M${N} ${N} L${N} ${N} L${N} ${N} Z" fill="currentColor"/>`);
const HEAD_COUNT: Record<ArrowHead, number> = { none: 0, end: 1, both: 2 };

const attr = (tag: string, name: string): string | undefined => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const styleOf = (style: string, prop: string): string | undefined => new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(style)?.[1]?.trim();
const px = (v: string | undefined): number | null => (v !== undefined && /^-?[\d.]+px$/.test(v) ? parseFloat(v) : null);
const round = (v: number): number => Math.round(v * 100) / 100 || 0;

/** The head tips after the shaft, or null when the inside holds anything else. */
function headTips(rest: string, count: number): Point[] | null {
  const tips: Point[] = [];
  let left = rest;
  for (let m = HEAD.exec(left); m; m = HEAD.exec(left)) {
    tips.push({ x: Number(m[1]), y: Number(m[2]) });
    left = left.slice(m[0].length);
  }
  return left === '' && tips.length === count ? tips : null;
}

/**
 * The arrow talk.element's html describes, or null when it is not an x-arrow or its inside is
 * not what the app generates (hand edited): then the section is read-only. The sidecar's
 * readArrow is the full check, so setArrow may still refuse an arrow whose numbers were edited.
 */
export function arrowValues(html: string): ArrowValues | null {
  const open = /^<svg\b[^>]*>/.exec(html)?.[0];
  if (!open || !html.endsWith('</svg>') || !attr(open, 'class')?.split(/\s+/).includes('x-arrow')) return null;
  const head = attr(open, 'data-head') as ArrowHead;
  const style = attr(open, 'style') ?? '';
  const left = px(styleOf(style, 'left')), top = px(styleOf(style, 'top'));
  if (!ARROW_HEADS.includes(head) || left === null || top === null) return null;
  const inner = html.slice(open.length, -'</svg>'.length);
  const shaft = SHAFT.exec(inner);
  const tips = shaft && headTips(inner.slice(shaft[0].length), HEAD_COUNT[head]);
  if (!shaft || !tips) return null;
  const [x1, y1, x2, y2, width] = shaft.slice(1).map(Number) as [number, number, number, number, number];
  const a = head === 'both' ? tips[1]! : { x: x1, y: y1 };
  const b = head === 'none' ? { x: x2, y: y2 } : tips[0]!;
  const stage = (p: Point): Point => ({ x: round(left + p.x), y: round(top + p.y) });
  return { from: stage(a), to: stage(b), head, width, color: styleOf(style, 'color') ?? '' };
}

type SetArrowOp = Extract<LeafEditOp, { op: 'setArrow' }>;
type SetStyleOp = Extract<LeafEditOp, { op: 'setStyle' }>;

export const arrowHeadOp = (id: string, v: ArrowValues, head: ArrowHead): SetArrowOp =>
  ({ op: 'setArrow', args: { id, from: v.from, to: v.to, head } });

/** Thickness is clamped to what setArrow accepts. */
export const arrowWidthOp = (id: string, v: ArrowValues, width: number): SetArrowOp =>
  ({ op: 'setArrow', args: { id, from: v.from, to: v.to, width: Math.min(ARROW_WIDTH.max, Math.max(ARROW_WIDTH.min, width)) } });

/** The arrow draws in currentColor, so its colour is the element's CSS color. */
export const arrowColorOp = (id: string, color: string): SetStyleOp => ({ op: 'setStyle', args: { id, style: { color } } });

/**
 * The op for a colour the picker committed (its native change event, not each input while the
 * user drags), or null when it is the arrow's colour already: one pick is one undo step.
 */
export const arrowColorCommit = (id: string, current: string, picked: string): SetStyleOp | null =>
  (picked.toLowerCase() === current.toLowerCase() ? null : arrowColorOp(id, picked));
