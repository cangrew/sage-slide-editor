// The Shape inspector's paint section: what it shows for a selected SVG part (C1.4's svg info)
// and the setSvgAttrs op a change sends. Paint precedence is core's (edit-svg.ts): a hex or
// none is written as an attribute, a var() theme token as inline style. Pure.
import type { CanvasSvgInfo } from '@sage/app-core/inspector-canvas';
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

/** The pseudo attributes of a part moved by transform: its leading translate's x and y. */
type Offset = 'tx' | 'ty';
export interface GeometryRow { label: string; attr: string; value: number | string }
export interface Geometry { rows: GeometryRow[]; disabled: boolean; hint?: string }

const BOX: [string, string][] = [['X', 'x'], ['Y', 'y'], ['W', 'width'], ['H', 'height']];
const MOVED: [string, Offset][] = [['X', 'tx'], ['Y', 'ty']];
/** The rows per kind (label, attribute). Kinds not listed (svg, tspan, other) have none. */
const KIND_ROWS: Record<string, [string, string][]> = {
  rect: BOX, image: BOX, use: BOX, text: BOX.slice(0, 2),
  circle: [['X', 'cx'], ['Y', 'cy'], ['R', 'r']],
  ellipse: [['X', 'cx'], ['Y', 'cy'], ['RX', 'rx'], ['RY', 'ry']],
  line: [['X1', 'x1'], ['Y1', 'y1'], ['X2', 'x2'], ['Y2', 'y2']],
  path: MOVED, polyline: MOVED, polygon: MOVED, g: MOVED,
};
const SIZES = new Set(['width', 'height', 'r', 'rx', 'ry']);
const NOT_ALIGNED = 'Geometry applies to parts without rotation or skew. Move or resize this one on the canvas.';
const LONG_TRANSFORM = 'This part\'s transform is too long to edit here. Move it on the canvas.';
const NOT_TRANSLATE = 'This part\'s transform does not start with a translate. Move it on the canvas.';

/** The rows for a kind (own keys only, so "constructor" or "__proto__" finds none). */
const kindRows = (kind: string): [string, string][] => (Object.hasOwn(KIND_ROWS, kind) ? KIND_ROWS[kind]! : []);

/** True when the part is placed by transform but its transform was left out of the info as too long. */
const transformUnread = (svg: CanvasSvgInfo): boolean => svg.truncated && svg.attrs.transform === undefined;

const NUMBER = /^\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)(?:px)?\s*$/i;
/** A user-unit number, or the text as written when it is not one ("50%", "1 2 3"); absent is 0. */
function userNumber(v: string | undefined): number | string {
  if (v === undefined) return 0;
  const m = NUMBER.exec(v);
  return m && Number.isFinite(Number(m[1])) ? Number(m[1]) : v;
}

// The SVG number grammar (core's, in edit-svg.ts): "10-20" and ".5.5" are two numbers each.
const NUM = String.raw`[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?`;
const LEADING_TRANSLATE = new RegExp(String.raw`^\s*translate\s*\(\s*(${NUM})(?:\s*,?\s*(${NUM}))?\s*\)\s*,?\s*`);

/** The leading translate of a transform list: [0, 0] when there is no transform, undefined when it does not start with a readable translate. */
function leadingTranslate(transform: string | undefined): [number, number] | undefined {
  if ((transform ?? '').trim() === '') return [0, 0];
  const m = LEADING_TRANSLATE.exec(transform!);
  const xy: [number, number] | undefined = m ? [Number(m[1]), Number(m[2] ?? 0)] : undefined;
  return xy?.every(Number.isFinite) ? xy : undefined;
}

/** A number as core writes an attribute: at most three decimals. */
const fmt = (v: number): string => String(+v.toFixed(3));

/** `transform` with its leading translate set to (x, y), or one prepended, so a move stays one translate. */
export function mergeTranslate(transform: string | undefined, x: number, y: number): string {
  const rest = (transform ?? '').replace(LEADING_TRANSLATE, '').trim();
  const t = `translate(${fmt(x)} ${fmt(y)})`;
  return rest === '' ? t : `${t} ${rest}`;
}

/** Why a part's rows cannot be edited, or undefined when they can. */
function refusal(svg: CanvasSvgInfo, moved: boolean): string | undefined {
  if (!svg.axisAligned) return NOT_ALIGNED;
  if (!moved) return undefined;
  if (transformUnread(svg)) return LONG_TRANSFORM;
  return leadingTranslate(svg.attrs.transform) ? undefined : NOT_TRANSLATE;
}

/** The geometry rows for a part: disabled, with a hint, when it is rotated or skewed. */
export function geometryRows(svg: CanvasSvgInfo): Geometry {
  const kind = kindRows(svg.kind);
  const hint = refusal(svg, kind === MOVED);
  // An unreadable translate shows no number, so a 0 is never taken for the part's position.
  const [tx, ty] = leadingTranslate(svg.attrs.transform) ?? ['', ''];
  const rows = kind.map(([label, attr]) =>
    ({ label, attr, value: attr === 'tx' ? tx : attr === 'ty' ? ty : userNumber(svg.attrs[attr]) }));
  return hint ? { rows, disabled: true, hint } : { rows, disabled: false };
}

/** The setSvgAttrs op a row change sends: undefined on a rotated part, a negative size or an unread transform. */
export function geometryOp(id: string, svg: CanvasSvgInfo, attr: string, value: number): { op: 'setSvgAttrs'; args: EditArgs<'setSvgAttrs'> } | undefined {
  if (!svg.axisAligned || !Number.isFinite(value) || (SIZES.has(attr) && value < 0)) return undefined;
  if (attr !== 'tx' && attr !== 'ty') return { op: 'setSvgAttrs', args: { id, attrs: { [attr]: value } } };
  const xy = transformUnread(svg) ? undefined : leadingTranslate(svg.attrs.transform);
  if (!xy) return undefined;
  const [tx, ty] = xy;
  const transform = attr === 'tx' ? mergeTranslate(svg.attrs.transform, value, ty) : mergeTranslate(svg.attrs.transform, tx, value);
  return { op: 'setSvgAttrs', args: { id, attrs: { transform } } };
}
