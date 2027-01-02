// Canvas overlay messages (packages/engine/src/canvas.js) and the models they carry (the canvas
// half of Inspector.swift). The overlay posts `{kind: 'canvas', type, ...}` bodies; this parses
// them and says which source edit each asks for.

import { z } from 'zod';
import { editOpTitle, styleArgsPx, styleArgsSchema, type EditOp, type LeafEditOp, type StyleArgs, type SvgAttrValue } from './edit-protocol.ts';
import { isObject } from './json.ts';

/** A box in the canvas web view's coordinates (CSS px, top-left origin). */
export interface CanvasRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A point in stage px. */
export interface CanvasPoint {
  x: number;
  y: number;
}

/** An element's computed text formatting, as the canvas reports it. */
export interface CanvasTextInfo {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  /** "#rrggbb" (or the browser's CSS colour when it has transparency). */
  color: string;
  /** left, center, right or justify. */
  align: string;
  family: string;
}

/** An SVG part's computed paint (inherited values included), as the canvas reports it. */
export interface CanvasSvgPaint {
  /** "#rrggbb", "none", or the browser's CSS value (a url() paint server). */
  fill: string;
  stroke: string;
  /** In px, or the CSS value when it keeps another unit ("10%"). */
  strokeWidth: number | string;
  /** The computed stroke-dasharray ("none" or "4px, 2px"). */
  dash: string;
  cap: string;
}

/** A selected SVG part (opts.diagram): what the Shape inspector edits. */
export interface CanvasSvgInfo {
  /** The tag (rect, circle, path, text, g, svg, ...), or "other". */
  kind: string;
  /** The element's own attributes (geometry and paint first when the count cap bites). */
  attrs: Record<string, string>;
  /** Some attributes were left out (oversized, prototype-named, or past the count cap). */
  truncated: boolean;
  paint: CanvasSvgPaint;
  /** Maps to the stage without rotation or skew, so geometry rows apply. */
  axisAligned: boolean;
  /** A text with no tspan parts: it can be retyped in place. */
  textEditable: boolean;
  /** A connector path's ends (element ids), anchors and route; null for any other part. */
  connector: { from: string | null; to: string | null; fromAnchor: string; toAnchor: string; route: string } | null;
}

/** The selected object as the canvas reports it (stage px). */
export interface CanvasObject {
  id: string;
  tag: string;
  left: number;
  top: number;
  width: number;
  height: number;
  fontSize: number;
  movable: boolean;
  editable: boolean;
  html?: string;
  src?: string;
  /** Where the element is in the canvas web view: the format bar floats there. */
  rect?: CanvasRect;
  /** Its computed text formatting. */
  text?: CanvasTextInfo;
  /** Set for an SVG part under opts.diagram. */
  svg?: CanvasSvgInfo;
}

/** The formatting at the text selection while the caret is in an element's text. */
export interface CanvasTextState {
  id: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string;
  /** A range is selected (format commands apply to it inline), not just a caret. */
  range: boolean;
}

/** A CanvasObject with the same defaults as the Swift initializer. */
export function canvasObject(o: Partial<CanvasObject> & { id: string }): CanvasObject {
  return { tag: 'div', left: 0, top: 0, width: 0, height: 0, fontSize: 16, movable: true, editable: false, ...o };
}

/**
 * How the inspector names an object: `#c1-eye`, or for an element without an id (an address,
 * `g1>div.t`) the last step inside its named ancestor: `div.t in #g1`.
 */
export function describeCanvasObject(id: string): string {
  const parts = id.split('>');
  if (parts.length < 2) return `#${id}`;
  return `${parts[parts.length - 1]!.split(':')[0]} in #${parts[0]}`;
}

/** The status line for a refused canvas press: 'connector-attached' for a connector's body, else a block's text. */
export function canvasRefusalStatus(id: string, reason: string): string {
  return reason === 'connector-attached'
    ? `${describeCanvasObject(id)} is attached at both ends: drag an end handle to move it.`
    : `${describeCanvasObject(id)} holds other blocks: click it again to select the text inside, or double-click the text.`;
}

/** A format-bar command for SageCanvas.format(cmd, value). */
export type CanvasFormat =
  | { kind: 'bold' } | { kind: 'italic' } | { kind: 'underline' }
  | { kind: 'color'; value: string }
  | { kind: 'align'; value: string }
  | { kind: 'fontSize'; value: number }
  | { kind: 'fontFamily'; value: string };

export const canvasCommand = (f: CanvasFormat): string => f.kind;

/** The command's value (a CSS string or a px number), or undefined for the toggles. */
export const canvasCommandValue = (f: CanvasFormat): string | number | undefined => ('value' in f ? f.value : undefined);

export type CanvasMessage =
  | { type: 'select'; object?: CanvasObject }
  /** `position` is "relative" when the object sat in the page flow. */
  | { type: 'move'; id: string; left: number; top: number; position?: string }
  | { type: 'resize'; id: string; left: number; top: number; width: number; height: number; position?: string }
  /** A drawing part's new attributes (a drag or nudges settled): setSvgAttrs, which checks them again. */
  | { type: 'svg'; id: string; attrs: Record<string, SvgAttrValue> }
  /** A connector end dropped: its d, data-<end> and data-<end>-anchor (null: detached), and its heads' new d. */
  | { type: 'wire'; id: string; end: 'from' | 'to'; attrs: Record<string, SvgAttrValue>; heads: { id: string; d: string }[] }
  /** `rebind`: the edit replaced parts of the text the film animates, so the film must reload. */
  | { type: 'text'; id: string; html: string; rebind: boolean }
  /** An edit replaced animated parts and was then cancelled: reload the film. */
  | { type: 'rebind' }
  /** A format command for the whole element (already applied in the page). */
  | { type: 'style'; id: string; style: StyleArgs }
  /** The caret went into #id's text (absent: left it). */
  | { type: 'editing'; id?: string }
  | { type: 'format'; state: CanvasTextState }
  | { type: 'rect'; id: string; rect: CanvasRect }
  | { type: 'refused'; id: string; reason: string }
  /** Building: Delete or Backspace asked to delete the selected object. */
  | { type: 'delete'; id: string }
  /** Building: an arrow endpoint drag ended; from and to are stage px. Hosts ignore it until A8.10. */
  | { type: 'arrow'; id: string; from: CanvasPoint; to: CanvasPoint }
  /** Building (opts.diagram): a free arrow's tail or head was dropped on #target at anchor, to become a connector. */
  | { type: 'convert'; id: string; end: 'tail' | 'head'; target: string; anchor: string }
  /** The film started or stopped playing: the overlay stepped aside or came back. */
  | { type: 'playing'; playing: boolean };

const pointSchema = z.object({ x: z.number(), y: z.number() });
const rectSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const textInfoSchema = z.object({
  bold: z.boolean(), italic: z.boolean(), underline: z.boolean(), color: z.string(), align: z.string(), family: z.string(),
});
// The page runs talk JS, so an svg block is bounded: short names, values and paint strings, and
// no more attributes than an edit op may carry.
const SVG_MAX_ATTRS = 32;
const SVG_MAX_NAME = 64;
const SVG_MAX_VALUE = 4096;
const SVG_MAX_PAINT = 256;
const SVG_MAX_KIND = 32;
const paintText = z.string().max(SVG_MAX_PAINT);
const svgInfoSchema = z.object({
  kind: z.string().max(SVG_MAX_KIND),
  attrs: z.record(z.string().max(SVG_MAX_NAME), z.string().max(SVG_MAX_VALUE))
    .refine((a) => Object.keys(a).length <= SVG_MAX_ATTRS, 'too many attributes'),
  paint: z.object({ fill: paintText, stroke: paintText, strokeWidth: z.union([z.number(), paintText]), dash: paintText, cap: paintText }),
  truncated: z.boolean(), axisAligned: z.boolean(), textEditable: z.boolean(),
  connector: z.object({ from: z.string().max(SVG_MAX_VALUE).nullable(), to: z.string().max(SVG_MAX_VALUE).nullable(),
    fromAnchor: paintText, toAnchor: paintText, route: paintText }).nullable(),
});
/** Counts the attrs before the schema parses them, so a huge attrs object costs no parsing work. */
const attrsFit = (svg: unknown): boolean =>
  isObject(svg) && isObject(svg.attrs) && Object.keys(svg.attrs).length <= SVG_MAX_ATTRS;
// An svg message's bounds: an id or address, and one to SVG_MAX_ATTRS short names with finite
// numbers, bounded strings or null. core's setSvgAttrs allowlist stays the final gate.
const SVG_MAX_ID = 1024;
const svgMessageSchema = z.object({
  id: z.string().min(1).max(SVG_MAX_ID),
  attrs: z.record(z.string().max(SVG_MAX_NAME), z.union([z.number(), z.string().max(SVG_MAX_VALUE), z.null()]))
    .refine((a) => Object.keys(a).length > 0, 'attrs is empty'),
});
// A wire message: the svg message's bounds, an end, and a few heads with short ids and bounded d (canvas.js posts at most WIRE_MAX_HEADS).
const WIRE_MAX_HEADS = 4;
const wireMessageSchema = svgMessageSchema.extend({
  end: z.enum(['from', 'to']),
  heads: z.array(z.object({ id: z.string().min(1).max(SVG_MAX_ID), d: z.string().max(SVG_MAX_VALUE) })).max(WIRE_MAX_HEADS),
});
// A convert message: the arrow's and the target's ids, an end, and an anchor name or "fx,fy" fraction.
const CONVERT_MAX_ANCHOR = 64;
const convertMessageSchema = z.object({
  id: z.string().min(1).max(SVG_MAX_ID), end: z.enum(['tail', 'head']),
  target: z.string().min(1).max(SVG_MAX_ID), anchor: z.string().min(1).max(CONVERT_MAX_ANCHOR),
});
const objectSchema = z.object({
  id: z.string(), tag: z.string(), left: z.number(), top: z.number(), width: z.number(), height: z.number(), fontSize: z.number(),
  movable: z.boolean(), editable: z.boolean(),
  html: z.string().nullish(), src: z.string().nullish(), rect: rectSchema.nullish(), text: textInfoSchema.nullish(),
});
const textStateSchema = z.object({
  id: z.string(), bold: z.boolean(), italic: z.boolean(), underline: z.boolean(), color: z.string(), range: z.boolean(),
});

const finite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function parseObject(body: Record<string, unknown>): CanvasObject | undefined {
  const r = objectSchema.safeParse(body);
  if (!r.success) return undefined;
  const { html, src, rect, text: info, ...rest } = r.data;
  // A malformed or oversized svg block is dropped; the selection itself still stands.
  const svg = body.svg == null || !attrsFit(body.svg) ? undefined : svgInfoSchema.safeParse(body.svg);
  return {
    ...rest,
    ...(html != null ? { html } : {}),
    ...(src != null ? { src } : {}),
    ...(rect != null ? { rect } : {}),
    ...(info != null ? { text: info } : {}),
    ...(svg?.success ? { svg: svg.data } : {}),
  };
}

/** Parses a `{kind: 'canvas', type, ...}` message body (undefined for anything else). */
export function parseCanvasMessage(body: unknown): CanvasMessage | undefined {
  if (!isObject(body)) return undefined;
  const type = text(body.type);
  const id = text(body.id);
  const position = text(body.position);
  const withPosition = position === undefined ? {} : { position };
  switch (type) {
    case 'select': {
      if (id === undefined) return { type: 'select' };
      const object = parseObject(body);
      return object ? { type: 'select', object } : undefined;
    }
    case 'move': {
      const left = finite(body.left), top = finite(body.top);
      return id === undefined || left === undefined || top === undefined ? undefined : { type: 'move', id, left, top, ...withPosition };
    }
    case 'resize': {
      const left = finite(body.left), top = finite(body.top), width = finite(body.width), height = finite(body.height);
      if (id === undefined || left === undefined || top === undefined || width === undefined || height === undefined) return undefined;
      return { type: 'resize', id, left, top, width, height, ...withPosition };
    }
    case 'svg': {
      const svg = attrsFit(body) ? svgMessageSchema.safeParse(body) : undefined;
      return svg?.success ? { type: 'svg', ...svg.data } : undefined;
    }
    case 'wire': {
      const wire = attrsFit(body) && Array.isArray(body.heads) && body.heads.length <= WIRE_MAX_HEADS ? wireMessageSchema.safeParse(body) : undefined;
      return wire?.success ? { type: 'wire', ...wire.data } : undefined;
    }
    case 'text': {
      const html = text(body.html);
      return id === undefined || html === undefined ? undefined : { type: 'text', id, html, rebind: body.rebind === true };
    }
    case 'style': {
      if (id === undefined || !isObject(body.style) || Object.keys(body.style).length === 0) return undefined;
      const style = styleArgsSchema.safeParse(body.style);
      return style.success ? { type: 'style', id, style: style.data } : undefined;
    }
    case 'editing': return id === undefined ? { type: 'editing' } : { type: 'editing', id };
    case 'format': {
      const state = id === undefined ? undefined : textStateSchema.safeParse(body);
      return state?.success ? { type: 'format', state: state.data } : undefined;
    }
    case 'rect': {
      const rect = id === undefined ? undefined : rectSchema.safeParse(body.rect);
      return id !== undefined && rect?.success ? { type: 'rect', id, rect: rect.data } : undefined;
    }
    case 'rebind': return { type: 'rebind' };
    case 'refused': return id === undefined ? undefined : { type: 'refused', id, reason: text(body.reason) ?? '' };
    case 'delete': return id === undefined ? undefined : { type: 'delete', id };
    case 'arrow': {
      const from = pointSchema.safeParse(body.from), to = pointSchema.safeParse(body.to);
      return id !== undefined && from.success && to.success ? { type: 'arrow', id, from: from.data, to: to.data } : undefined;
    }
    case 'convert': {
      const convert = convertMessageSchema.safeParse(body);
      return convert.success ? { type: 'convert', ...convert.data } : undefined;
    }
    case 'playing': return typeof body.playing === 'boolean' ? { type: 'playing', playing: body.playing } : undefined;
    default: return undefined;
  }
}

/** True when the film must reload after this message's edit (see `text`'s `rebind`). */
export function canvasMessageNeedsReload(m: CanvasMessage): boolean {
  return m.type === 'text' ? m.rebind : m.type === 'rebind';
}

const positionOf = (m: { position?: string }): { position?: string } => (m.position === undefined ? {} : { position: m.position });

/** A dropped end's connector edit, with each head's new d in one batch so one undo takes them all back. */
function wireEditOp(m: Extract<CanvasMessage, { type: 'wire' }>): EditOp {
  const target: LeafEditOp = { op: 'setSvgAttrs', args: { id: m.id, attrs: m.attrs } };
  if (m.heads.length === 0) return target;
  const heads = m.heads.map((h): LeafEditOp => ({ op: 'setSvgAttrs', args: { id: h.id, attrs: { d: h.d } } }));
  return { op: 'batch', args: { title: editOpTitle(target), ops: [target, ...heads] } };
}

/** The source edit a canvas change asks for. */
export function canvasMessageEditOp(m: CanvasMessage): EditOp | undefined {
  switch (m.type) {
    case 'move': return { op: 'setStyle', args: { id: m.id, style: styleArgsPx({ left: m.left, top: m.top, ...positionOf(m) }) } };
    case 'resize':
      return { op: 'setStyle', args: { id: m.id, style: styleArgsPx({ left: m.left, top: m.top, width: m.width, height: m.height, ...positionOf(m) }) } };
    case 'svg': return { op: 'setSvgAttrs', args: { id: m.id, attrs: m.attrs } };
    case 'wire': return wireEditOp(m);
    case 'text': return { op: 'setText', args: { id: m.id, html: m.html } };
    case 'style': return { op: 'setStyle', args: { id: m.id, style: m.style } };
    default: return undefined;
  }
}
