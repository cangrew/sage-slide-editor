// The current beat and hold the inspector edits (TalkWindowModel+Editing.swift): the hold the
// canvas is at, its beat in talk.json, and the beat's hold relative to its start. Pure.
import { InspectorFormat, type SpineBeat, type SpineChapter } from '@sage/app-core/inspector';
import type { Hold } from '@sage/app-core/talk-folder';
import type { CanvasPaint } from '@sage/app-core/inspector-canvas';
import type { ElementBuild } from '@sage/app-core/build-protocol';
import { styleTitle, type EditArgs, type EditOp, type LeafEditOp } from '@sage/app-core/edit-protocol';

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

// Arrow.

export type ArrowHead = NonNullable<EditArgs<'setArrow'>['head']>;
export const ARROW_HEADS: readonly ArrowHead[] = ['none', 'end', 'both'];
export const ARROW_WIDTH = { min: 1, max: 24 } as const;

interface Point { x: number; y: number }

/** An x-arrow's values, in stage px: what setArrow needs to keep it where it is. */
export interface ArrowValues { from: Point; to: Point; head: ArrowHead; width: number; color: string }

const N = '(-?[\\d.]+)';
const SHAFT = new RegExp(`^<line class="shaft" x1="${N}" y1="${N}" x2="${N}" y2="${N}" stroke="currentColor" stroke-width="${N}"`);
const TIP = /<path class="head" d="M(-?[\d.]+) (-?[\d.]+)/g;
/** One attribute of an open tag, read from where the last one ended: a name, then a double-quoted value or none. */
const ATTR = /\s+([a-z][\w:-]*)(?:="([^"&]*)")?/iy;
const attrAt = (html: string, at: number): RegExpExecArray | null => { ATTR.lastIndex = at; return ATTR.exec(html); };

const styleOf = (style: string, prop: string): string | undefined => new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(style)?.[1]?.trim();
const px = (v: string | undefined): number | null => (v !== undefined && /^-?[\d.]+px$/.test(v) ? parseFloat(v) : null);
const round = (v: number): number => Math.round(v * 100) / 100 || 0;

/**
 * The attributes of the <svg> open tag `html` starts with, and where the tag ends, or null when
 * the tag holds anything else (a single-quoted or unquoted value, an entity, a repeated name),
 * so no quoted value can pass for an attribute.
 */
function svgOpenTag(html: string): { attrs: Map<string, string>; end: number } | null {
  if (!html.startsWith('<svg')) return null;
  const attrs = new Map<string, string>();
  let at = '<svg'.length;
  for (let m = attrAt(html, at); m; m = attrAt(html, at)) {
    const name = m[1]!.toLowerCase();
    if (attrs.has(name)) return null;
    attrs.set(name, m[2] ?? '');
    at += m[0].length;
  }
  const close = /\s*>/y;
  close.lastIndex = at;
  return close.exec(html) ? { attrs, end: close.lastIndex } : null;
}

/** arrowParts in packages/core primitives.ts, which the renderer cannot import: the box, viewBox and inner markup. */
function arrowMarkup(from: Point, to: Point, head: ArrowHead, width: number): { x: number; y: number; viewBox: string; inner: string } | null {
  if (!(width >= ARROW_WIDTH.min && width <= ARROW_WIDTH.max)) return null;
  const f = { x: round(from.x), y: round(from.y) }, t = { x: round(to.x), y: round(to.y) };
  const pad = Math.max(3 * width, 12);
  const x = round(Math.min(f.x, t.x) - pad), y = round(Math.min(f.y, t.y) - pad);
  const a = { x: round(f.x - x), y: round(f.y - y) }, b = { x: round(t.x - x), y: round(t.y - y) };
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len === 0) return null;
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const headLen = Math.min(Math.max(4 * width, 10), len / 2);
  const cutEnd = head === 'none' ? 0 : headLen, cutStart = head === 'both' ? headLen : 0;
  const tip = (p: Point, dx: number, dy: number): string => {
    const bx = p.x - dx * headLen, by = p.y - dy * headLen, half = headLen / 2;
    const pts = [[p.x, p.y], [bx - dy * half, by + dx * half], [bx + dy * half, by - dx * half]];
    return `<path class="head" d="${pts.map(([qx, qy], i) => `${i ? 'L' : 'M'}${round(qx!)} ${round(qy!)}`).join(' ')} Z" fill="currentColor"/>`;
  };
  const shaft = `<line class="shaft" x1="${round(a.x + ux * cutStart)}" y1="${round(a.y + uy * cutStart)}" x2="${round(b.x - ux * cutEnd)}" y2="${round(b.y - uy * cutEnd)}" stroke="currentColor" stroke-width="${width}" stroke-linecap="round"/>`;
  const viewBox = `0 0 ${round(Math.abs(t.x - f.x) + 2 * pad)} ${round(Math.abs(t.y - f.y) + 2 * pad)}`;
  return { x, y, viewBox, inner: shaft + (head !== 'none' ? tip(b, ux, uy) : '') + (head === 'both' ? tip(a, -ux, -uy) : '') };
}

/**
 * The arrow talk.element's html describes, or null when it is not an x-arrow or its markup is
 * not what the app generates (hand edited): then the section is read-only. This is the sidecar
 * readArrow's check: the inside and viewBox must be what the endpoints, head and width give.
 */
export function arrowValues(html: string): ArrowValues | null {
  const open = svgOpenTag(html);
  if (!open || !html.endsWith('</svg>') || !open.attrs.get('class')?.split(/\s+/).includes('x-arrow')) return null;
  const head = open.attrs.get('data-head') as ArrowHead;
  const style = open.attrs.get('style') ?? '';
  const left = px(styleOf(style, 'left')), top = px(styleOf(style, 'top'));
  const inner = html.slice(open.end, -'</svg>'.length);
  const shaft = SHAFT.exec(inner);
  if (!ARROW_HEADS.includes(head) || left === null || top === null || !shaft) return null;
  const [x1, y1, x2, y2, width] = shaft.slice(1).map(Number) as [number, number, number, number, number];
  const tips = [...inner.matchAll(TIP)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
  const a = head === 'both' ? tips[1] : { x: x1, y: y1 };
  const b = head === 'none' ? { x: x2, y: y2 } : tips[0];
  if (!a || !b) return null;
  const stage = (p: Point): Point => ({ x: round(left + p.x), y: round(top + p.y) });
  const v: ArrowValues = { from: stage(a), to: stage(b), head, width, color: styleOf(style, 'color') ?? '' };
  const parts = arrowMarkup(v.from, v.to, head, width);
  return parts && parts.inner === inner && parts.viewBox === open.attrs.get('viewbox') ? v : null;
}

/** Stage px the canvas may be off by: it reports left and top rounded to whole px. */
const CANVAS_SLACK = 1;

/**
 * Whether `v` still describes the arrow the canvas shows: after a drag or an Arrange edit the
 * canvas box moves before talk.element answers again, and a setArrow from the old endpoints
 * would move the arrow back.
 */
export function arrowCurrent(v: ArrowValues, box: { left: number; top: number }): boolean {
  const parts = arrowMarkup(v.from, v.to, v.head, v.width);
  return !!parts && Math.abs(parts.x - box.left) <= CANVAS_SLACK && Math.abs(parts.y - box.top) <= CANVAS_SLACK;
}

type SetArrowOp = Extract<LeafEditOp, { op: 'setArrow' }>;
type SetStyleOp = Extract<LeafEditOp, { op: 'setStyle' }>;

export const arrowHeadOp = (id: string, v: ArrowValues, head: ArrowHead): SetArrowOp =>
  ({ op: 'setArrow', args: { id, from: v.from, to: v.to, head } });

/** Thickness is clamped to what setArrow accepts; null when that is the width it has already. */
export function arrowWidthOp(id: string, v: ArrowValues, width: number): SetArrowOp | null {
  const w = Math.min(ARROW_WIDTH.max, Math.max(ARROW_WIDTH.min, width));
  return w === v.width ? null : { op: 'setArrow', args: { id, from: v.from, to: v.to, width: w } };
}

/** The arrow draws in currentColor, so its colour is the element's CSS color. */
export const arrowColorOp = (id: string, color: string): SetStyleOp => ({ op: 'setStyle', args: { id, style: { color } } });

/**
 * The op for a colour the picker committed (its native change event, not each input while the
 * user drags), or null when it is the arrow's colour already: one pick is one undo step.
 */
export const arrowColorCommit = (id: string, current: string, picked: string): SetStyleOp | null =>
  (picked.toLowerCase() === current.toLowerCase() ? null : arrowColorOp(id, picked));
