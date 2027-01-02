// The Shape inspector's paint section: what it shows for a selected SVG part (C1.4's svg info)
// and the setSvgAttrs op a change sends. Paint precedence is core's (edit-svg.ts): a hex or
// none is written as an attribute, a var() theme token as inline style. Pure.
import type { CanvasObject, CanvasSvgInfo } from '@sage/app-core/inspector-canvas';
import type { EditArgs } from '@sage/app-core/edit-protocol';
import { tokenOf } from './inspector-model.ts';

export const LINE_CAPS = ['butt', 'round', 'square'] as const;
export type LineCap = (typeof LINE_CAPS)[number];

export interface ShapePaint {
  /** "#rrggbb", "none", a theme token ("var(--a1)"), or the browser's CSS value. */
  fill: string;
  stroke: string;
  /** In px, or the CSS value when it keeps another unit ("10%"). */
  width: number | string;
  /** "none", or a space-separated list ("4 2"). */
  dash: string;
  cap: LineCap;
}

const ATTR = {
  fill: 'fill', stroke: 'stroke', width: 'stroke-width', dash: 'stroke-dasharray', cap: 'stroke-linecap',
} as const satisfies Record<keyof ShapePaint, string>;
const FIELDS = Object.keys(ATTR) as (keyof ShapePaint)[];

const isCap = (v: string): v is LineCap => (LINE_CAPS as readonly string[]).includes(v);

/** The value an inline style declares for `prop` (the last declaration, as in CSS), when it is a theme token. */
function inlineToken(style: string | undefined, prop: string): string | undefined {
  const decl = (style ?? '').split(';').map((d) => d.split(':')).findLast(([k]) => k?.trim().toLowerCase() === prop);
  return decl ? tokenOf(decl.slice(1).join(':'))?.value : undefined;
}

/** A dash list as setSvgAttrs takes it: "none" when blank, undefined when not non-negative numbers. */
export function parseDash(text: string): string | undefined {
  const t = text.trim();
  if (t === '' || t.toLowerCase() === 'none') return 'none';
  const parts = t.split(/[\s,]+/).map((p) => p.replace(/px$/i, ''));
  const ok = (p: string) => /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(p) && Number.isFinite(Number(p));
  return parts.every(ok) ? parts.join(' ') : undefined;
}

/** The dash a typed list changes the part to: undefined when it is refused or equals `current`. */
export function dashChange(text: string, current: string): string | undefined {
  const dash = parseDash(text);
  return dash === current ? undefined : dash;
}

/** The colour a well pick sends: undefined when it is the part's own colour (compared with the value, not the well's black placeholder). */
export const wellPick = (picked: string, value: string): string | undefined =>
  picked.toLowerCase() === value.toLowerCase() ? undefined : picked;

/** The section's values: a theme token the part's own inline style names wins over the computed colour. */
export function shapePaint(svg: CanvasSvgInfo): ShapePaint {
  const { paint, attrs } = svg;
  return {
    fill: inlineToken(attrs.style, 'fill') ?? paint.fill,
    stroke: inlineToken(attrs.style, 'stroke') ?? paint.stroke,
    width: paint.strokeWidth,
    dash: parseDash(paint.dash) ?? paint.dash,
    cap: isCap(paint.cap) ? paint.cap : 'butt',
  };
}

/** The setSvgAttrs op for a change: only the fields it names. */
export function shapePaintOp(id: string, change: Partial<ShapePaint>): { op: 'setSvgAttrs'; args: EditArgs<'setSvgAttrs'> } {
  const attrs = Object.fromEntries(FIELDS.filter((f) => change[f] !== undefined).map((f) => [ATTR[f], change[f]!]));
  return { op: 'setSvgAttrs', args: { id, attrs } };
}

// --- SVG text (C3): Content through setText, Size, Weight and Anchor through setSvgAttrs ---

export const TEXT_ANCHORS = ['start', 'middle', 'end'] as const;
export type TextAnchor = (typeof TEXT_ANCHORS)[number];

export interface ShapeText {
  /** The text as the drawing shows it; undefined when the part holds tspans (or is not text). */
  content: string | undefined;
  /** The font size in the drawing's units. */
  size: number;
  /** "normal", "bold", or a number weight as written. */
  weight: string;
  anchor: TextAnchor;
}

const isAnchor = (v: string | undefined): v is TextAnchor => (TEXT_ANCHORS as readonly (string | undefined)[]).includes(v);

/** The html setText takes for typed text: the characters, escaped, so typing never makes markup. */
export const svgTextHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The setText op a typed Content sends: undefined when it equals the shown text. */
export function svgTextContentOp(id: string, typed: string, current: string): { op: 'setText'; args: EditArgs<'setText'> } | undefined {
  return typed === current ? undefined : { op: 'setText', args: { id, html: svgTextHtml(typed) } };
}

// A font-size the Size field (in px) can show: unitless or px; em, % and the like read as computed.
const PX_SIZE = /^[+-]?(\d+\.?\d*|\.\d+)(px)?$/;

/** The text section's values: the part's own attributes first, else what the canvas computed. */
export function shapeText(o: CanvasObject, svg: CanvasSvgInfo): ShapeText {
  const { attrs } = svg, own = attrs['font-size']?.trim() ?? '';
  const size = PX_SIZE.test(own) ? parseFloat(own) : NaN;
  const anchor = [attrs['text-anchor'], svg.anchor].find(isAnchor);
  return {
    content: svg.text,
    size: Number.isFinite(size) ? size : o.fontSize,
    weight: attrs['font-weight'] ?? (o.text?.bold ? 'bold' : 'normal'),
    anchor: anchor ?? 'start',
  };
}

/** The Weight option shown for a weight, and whether it is exactly what is written (else a click on it writes it). */
export function svgWeightOption(weight: string): { on: 'normal' | 'bold'; exact: boolean } {
  const on = weight === 'bold' || Number(weight) >= 600 ? 'bold' : 'normal';
  return { on, exact: weight === on };
}

/** Why a text part has no Content field. */
export function svgTextHint(svg: CanvasSvgInfo): string {
  if (svg.kind === 'text') {
    return svg.textEditable ? 'This text is too long to retype here.' : 'This text holds tspan parts: select a part to retype it.';
  }
  return 'This part holds nested parts, or is too long to retype here.';
}

const TEXT_ATTR = { size: 'font-size', weight: 'font-weight', anchor: 'text-anchor' } as const;
type TextStyle = Partial<Pick<ShapeText, keyof typeof TEXT_ATTR>>;

/** The setSvgAttrs op for a Size, Weight or Anchor change: only the fields it names. */
export function svgTextStyleOp(id: string, change: TextStyle): { op: 'setSvgAttrs'; args: EditArgs<'setSvgAttrs'> } {
  const keys = Object.keys(TEXT_ATTR) as (keyof TextStyle)[];
  const attrs = Object.fromEntries(keys.filter((k) => change[k] !== undefined).map((k) => [TEXT_ATTR[k], change[k]!]));
  return { op: 'setSvgAttrs', args: { id, attrs } };
}
