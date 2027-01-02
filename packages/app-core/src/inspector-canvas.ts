// Canvas overlay messages (packages/engine/src/canvas.js) and the models they carry (the canvas
// half of Inspector.swift). The overlay posts `{kind: 'canvas', type, ...}` bodies; this parses
// them and says which source edit each asks for.

import { z } from 'zod';
import { editOpTitle, MAX_BATCH_OPS, styleArgsPx, styleArgsSchema, styleTitle, type EditOp, type LeafEditOp, type StyleArgs, type SvgAttrValue } from './edit-protocol.ts';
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

/** An element's computed paint, as the canvas reports it under opts.build (stage px). */
export interface CanvasPaint {
  /** The background colour: "#rrggbb", or the browser's CSS colour when it has transparency. */
  fill: string;
  borderWidth: number;
  borderStyle: string;
  borderColor: string;
  /** The top-left corner radius in px; null when the corner is elliptical. */
  radius: number | null;
  opacity: number;
}

/** One element sibling in canvas.js stack(id): its key (null when it has none), z-index and position. */
export interface CanvasStackEntry {
  id: string | null;
  z: number | 'auto';
  position: string;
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

/** A part in node mode: its vertex count, and the selected vertex (user units) or null. */
export interface CanvasNodes {
  id: string;
  count: number;
  selected: { index: number; x: number; y: number } | null;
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
  /** An image's alt attribute. */
  alt?: string;
  /** Where the element is in the canvas web view: the format bar floats there. */
  rect?: CanvasRect;
  /** Its computed text formatting. */
  text?: CanvasTextInfo;
  /** Under opts.build: its class attribute ('' when none). */
  cls?: string;
  /** Under opts.build: its data-made ('app' or 'claude'); absent when it has none. */
  made?: string;
  /** Under opts.build: its computed paint. */
  paint?: CanvasPaint;
  /** Under opts.build: the id of its .scene; absent outside a scene. */
  root?: string;
  /** Set for an SVG part under opts.diagram. */
  svg?: CanvasSvgInfo;
  /** Under opts.build: its own computed rotate in degrees (0 when none). */
  rotate?: number;
  /** Under opts.build: the rotate handle may turn it (never an x-arrow, a drawing's part or inside SVG). */
  rotatable?: boolean;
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

/** One member of a multi-selection edit (stage px). Members are ids, never addresses. */
export interface CanvasItem {
  id: string;
  left: number;
  top: number;
  width?: number;
  height?: number;
  /** "relative" when the object sat in the page flow. */
  position?: string;
  /** rotateMany: the member's new rotate in degrees (null: removed). */
  rotate?: number | null;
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

/** The kinds canvas.js setTool arms for draw-to-place. */
export const CANVAS_TOOL_KINDS = ['text', 'box', 'ellipse', 'arrow', 'image'] as const;
export type CanvasToolKind = (typeof CANVAS_TOOL_KINDS)[number];
/** The kinds drawn as a box; an arrow is drawn from its tail to its head. */
export type CanvasBoxToolKind = Exclude<CanvasToolKind, 'arrow'>;

/** A drawn arrow in stage px: the tail (x1, y1) is the press, the head (x2, y2) the release. */
export interface CanvasPlaceEnds {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** A drawn box in stage px; a click (or a side drawn to nothing) has width and height 0. */
export interface CanvasPlaceBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type CanvasMessage =
  /** `scope` (opts.diagram only): the entered drawing's key, or null outside any drawing. */
  | { type: 'select'; object?: CanvasObject; scope?: string | null }
  /** `position` is "relative" when the object sat in the page flow. */
  | { type: 'move'; id: string; left: number; top: number; position?: string }
  | { type: 'resize'; id: string; left: number; top: number; width: number; height: number; position?: string }
  /**
   * A drawing part's new attributes (a drag or nudges settled): setSvgAttrs, which checks them again.
   * `reload`: the part carries an inline dash (B.draw's state), so the film must reload.
   */
  | { type: 'svg'; id: string; attrs: Record<string, SvgAttrValue>; reload?: true }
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
  /** Node mode (Edit Points) on the part id: its vertex count and the selected vertex in user units; or off. */
  | ({ type: 'nodes'; active: true } & CanvasNodes)
  | { type: 'nodes'; active: false }
  /** Building: Delete or Backspace asked to delete the selected object. */
  | { type: 'delete'; id: string }
  /** Building: an arrow endpoint drag ended; from and to are stage px. The Linux host edits it with setArrow. */
  | { type: 'arrow'; id: string; from: CanvasPoint; to: CanvasPoint }
  /** Building (opts.diagram): a free arrow's tail or head was dropped on #target at anchor, to become a connector. */
  | { type: 'convert'; id: string; end: 'tail' | 'head'; target: string; anchor: string }
  /** Building: a right-click at stage point (x, y) selected #id (absent: nothing); show a menu. */
  | { type: 'menu'; id?: string; x: number; y: number }
  /** Building: an image file dropped at stage point (x, y); data is base64, at most MAX_DROP_BYTES. */
  | { type: 'drop'; name: string; mime: string; data: string; x: number; y: number }
  /** Building: a rotate handle drag ended; degrees (within 360), null to clear the key. */
  | { type: 'rotate'; id: string; rotate: number | null }
  /** The film started or stopped playing: the overlay stepped aside or came back. */
  | { type: 'playing'; playing: boolean }
  /** The multi-selection changed (empty: cleared). */
  | { type: 'selection'; ids: string[] }
  /** The set was dragged or nudged: one message for every member. */
  | { type: 'moveMany'; items: CanvasItem[] }
  /** The set was resized by its union handles; every item has width and height. */
  | { type: 'resizeMany'; items: CanvasItem[] }
  /** A draw with the armed tool ended in the scene `root` (the overlay disarmed itself). */
  | { type: 'place'; tool: CanvasBoxToolKind; root: string; box: CanvasPlaceBox }
  /** An arrow draw ended in the scene `root`. */
  | ({ type: 'place'; tool: 'arrow'; root: string } & CanvasPlaceEnds)
  /** The overlay's armed tool changed (null: Escape or text editing disarmed it). */
  | { type: 'tool'; tool: CanvasToolKind | null }
  /** A draw with the armed tool ended outside any visible scene (the overlay disarmed itself). */
  | { type: 'placeRefused' }
  /** A connector drawn with the tool: from and to (at least one) the ids its ends attach to, d its route in stage px. */
  | { type: 'connect' } & CanvasConnect
  /** The set was turned by its union rotate handle; every item has rotate. */
  | { type: 'rotateMany'; items: CanvasItem[] }
  /** An animation preview started or ended (SageCanvas.preview). */
  | { type: 'preview'; state: CanvasPreviewState };

/** The preview states the overlay posts; anything else is dropped, as talk JS shares the page. */
export const canvasPreviewStateSchema = z.enum(['playing', 'stopped']);
export type CanvasPreviewState = z.infer<typeof canvasPreviewStateSchema>;

export interface CanvasConnect {
  root: string;
  from?: string;
  to?: string;
  /** The attached ends' anchors ('auto', a name or a fraction), keyed like from and to. */
  anchors: { from?: string; to?: string };
  d: string;
  /** The ends that carry an arrowhead. */
  heads: ('from' | 'to')[];
}

const pointSchema = z.object({ x: z.number(), y: z.number() });
const rectSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const textInfoSchema = z.object({
  bold: z.boolean(), italic: z.boolean(), underline: z.boolean(), color: z.string(), align: z.string(), family: z.string(),
});
const paintSchema = z.object({
  fill: z.string(), borderWidth: z.number(), borderStyle: z.string(), borderColor: z.string(), radius: z.number().nullable(), opacity: z.number(),
});
const stackSchema = z.array(z.object({ id: z.string().nullable(), z: z.union([z.number(), z.literal('auto')]), position: z.string() }));
// The page runs talk JS, so an svg block is bounded: short names, values and paint strings, and
// no more attributes than an edit op may carry. SVG_MAX_ATTRS and SVG_MAX_VALUE are core's MAX_ATTRS
// and MAX_VALUE (app-core does not import core; inspector-security.test ties them).
export const SVG_MAX_ATTRS = 32;
const SVG_MAX_NAME = 64;
export const SVG_MAX_VALUE = 4096;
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
/** Counts the attrs before the schema parses them, so a huge attrs object costs no parsing work. An own
 *  `__proto__` (which the canvas never sends, and zod would drop without a word) makes the attrs malformed. */
const attrsFit = (svg: unknown): boolean =>
  isObject(svg) && isObject(svg.attrs) && !Object.hasOwn(svg.attrs, '__proto__') && Object.keys(svg.attrs).length <= SVG_MAX_ATTRS;
// An svg message's bounds: an id or address, and one to SVG_MAX_ATTRS short names with finite
// numbers, bounded strings or null. core's setSvgAttrs allowlist stays the final gate.
const SVG_MAX_ID = 1024;
export const NODES_MAX = 100_000;
const nodesSchema = z.object({
  id: z.string().min(1).max(SVG_MAX_ID),
  count: z.number().int().min(0).max(NODES_MAX),
  selected: z.object({ index: z.number().int().min(0).max(NODES_MAX), x: z.number().finite(), y: z.number().finite() }).nullable(),
}).refine((n) => n.selected === null || n.selected.index < n.count, 'selected vertex past the path');
const svgMessageSchema = z.object({
  id: z.string().min(1).max(SVG_MAX_ID),
  attrs: z.record(z.string().max(SVG_MAX_NAME), z.union([z.number(), z.string().max(SVG_MAX_VALUE), z.null()]))
    .refine((a) => Object.keys(a).length > 0, 'attrs is empty'),
  reload: z.boolean().optional(),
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
  html: z.string().nullish(), src: z.string().nullish(), alt: z.string().nullish(), rect: rectSchema.nullish(), text: textInfoSchema.nullish(),
  cls: z.string().nullish(), made: z.string().nullish(), paint: paintSchema.nullish(), root: z.string().nullish(),
  rotate: z.number().nullish(), rotatable: z.boolean().nullish(),
});
const textStateSchema = z.object({
  id: z.string(), bold: z.boolean(), italic: z.boolean(), underline: z.boolean(), color: z.string(), range: z.boolean(),
});

// A connect message is bounded too: short keys and anchors, and a d of M, L and C commands over
// plain numbers (so always finite) within an attribute value's length.
const CONNECT_MAX_KEY = 128;
const CONNECT_MAX_ANCHOR = 64;
const CONNECT_NUMBER = String.raw`(?: -?\d{1,9}(?:\.\d{1,6})?)`;
const CONNECT_D = new RegExp(`^M${CONNECT_NUMBER}{2}(?: L(?:${CONNECT_NUMBER}{2})+| C(?:${CONNECT_NUMBER}{6})+)*$`);
// Ids talk.compose connect takes (its elementId), and the engine's anchor grammar (wires.parseAnchor).
const CONNECT_ID = /^[A-Za-z_][\w-]*$/;
const CONNECT_FRACTION = String.raw`(?:0(?:\.\d+)?|1(?:\.0+)?|\.\d+)`;
const CONNECT_ANCHOR = new RegExp(`^(?:auto|center|top|right|bottom|left|(?:top|bottom)-(?:left|right)|${CONNECT_FRACTION}\\s*,\\s*${CONNECT_FRACTION})$`);
const connectKey = z.string().max(CONNECT_MAX_KEY).regex(CONNECT_ID);
const connectAnchor = z.string().max(CONNECT_MAX_ANCHOR).regex(CONNECT_ANCHOR);
const connectSchema = z.object({
  root: connectKey, from: connectKey.exactOptional(), to: connectKey.exactOptional(),
  anchors: z.strictObject({ from: connectAnchor.exactOptional(), to: connectAnchor.exactOptional() }),
  d: z.string().max(SVG_MAX_VALUE).regex(CONNECT_D),
  heads: z.array(z.enum(['from', 'to'])).max(2).refine((h) => new Set(h).size === h.length, 'each end once'),
}).refine((c) => (c.from !== undefined || c.to !== undefined) &&
  (c.from !== undefined) === (c.anchors.from !== undefined) && (c.to !== undefined) === (c.anchors.to !== undefined), 'an anchor for each attached end');
/**
 * The most ids a selection message may carry. The page runs talk JS Claude wrote, so the parser
 * refuses larger sets, non-finite numbers, duplicate ids, addresses (a batch cannot carry
 * addresses) and positions setStyle refuses. A moveMany, resizeMany or rotateMany holds at most
 * MAX_BATCH_OPS members, so a set that could not be written is refused rather than dropped.
 */
export const MAX_CANVAS_ITEMS = 500;
const itemPosition = z.enum(['relative', 'absolute', 'static']).exactOptional();
/** The most degrees a rotate message may carry either way (core's rotate range). */
const ROTATE_LIMIT = 360;
const rotateSchema = z.number().min(-ROTATE_LIMIT).max(ROTATE_LIMIT).nullable();
const memberId = z.string().min(1).refine((id) => !id.includes('>'), 'expected an element id, not an address');
const uniqueIds = (ids: string[]) => new Set(ids).size === ids.length;
const idsSchema = z.array(memberId).max(MAX_CANVAS_ITEMS).refine(uniqueIds, 'duplicate id');
/** True when `ids` could be a selected set: at most MAX_CANVAS_ITEMS distinct element ids, no addresses. */
export const isCanvasMemberIds = (ids: unknown): ids is string[] => idsSchema.safeParse(ids).success;
const moveItemSchema = z.object({ id: memberId, left: z.number(), top: z.number(), position: itemPosition });
const resizeItemSchema = moveItemSchema.extend({ width: z.number(), height: z.number() });
const itemsSchema = <T extends z.ZodType<CanvasItem>>(item: T) =>
  z.array(item).min(1).max(MAX_BATCH_OPS).refine((items) => uniqueIds(items.map((i) => i.id)), 'duplicate id');
const moveItemsSchema = itemsSchema(moveItemSchema);
const resizeItemsSchema = itemsSchema(resizeItemSchema);
const rotateItemSchema = moveItemSchema.extend({ rotate: rotateSchema });
const ITEMS_SCHEMAS = { moveMany: moveItemsSchema, resizeMany: resizeItemsSchema, rotateMany: itemsSchema(rotateItemSchema) } as const;

const toolKind = z.enum(CANVAS_TOOL_KINDS);
const finiteNumber = z.number().finite();
const placeSchema = z.union([
  z.object({
    tool: toolKind.exclude(['arrow']), root: z.string().min(1),
    box: z.object({ left: z.number(), top: z.number(), width: z.number().nonnegative(), height: z.number().nonnegative() }),
  }),
  z.object({ tool: z.literal('arrow'), root: z.string().min(1), x1: finiteNumber, y1: finiteNumber, x2: finiteNumber, y2: finiteNumber }),
]);

const finite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** The overlay's cap on a dropped image (canvas.js MAX_DROP_BYTES), and its length as base64. */
export const MAX_DROP_BYTES = 20 * 1024 * 1024;
const MAX_DROP_BASE64 = Math.ceil(MAX_DROP_BYTES / 3) * 4;
const MAX_DROP_NAME = 255;
const DROP_MIME = /^image\/[\w.+-]+$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** A bare file name: short, with no path separator or NUL (the page can post any string). */
const isDropName = (s: string): boolean => s.length > 0 && s.length <= MAX_DROP_NAME && !/[/\\\0]/.test(s);

function parseObject(body: Record<string, unknown>): CanvasObject | undefined {
  const r = objectSchema.safeParse(body);
  if (!r.success) return undefined;
  const { html, src, alt, rect, text: info, cls, made, paint, root, rotate, rotatable, ...rest } = r.data;
  // A malformed or oversized svg block is dropped; the selection itself still stands.
  const svg = body.svg == null || !attrsFit(body.svg) ? undefined : svgInfoSchema.safeParse(body.svg);
  return {
    ...rest,
    ...(cls != null ? { cls } : {}),
    ...(made != null ? { made } : {}),
    ...(paint != null ? { paint } : {}),
    ...(root != null ? { root } : {}),
    ...(rotate != null ? { rotate } : {}),
    ...(rotatable != null ? { rotatable } : {}),
    ...(html != null ? { html } : {}),
    ...(src != null ? { src } : {}),
    ...(alt != null ? { alt } : {}),
    ...(rect != null ? { rect } : {}),
    ...(info != null ? { text: info } : {}),
    ...(svg?.success ? { svg: svg.data } : {}),
  };
}

/** Parses canvas.js stack(id)'s result (undefined when it is not one). */
export function parseCanvasStack(body: unknown): CanvasStackEntry[] | undefined {
  const r = stackSchema.safeParse(body);
  return r.success ? r.data : undefined;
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
      const scope = body.scope === null ? null : text(body.scope);
      const withScope = scope === undefined ? {} : { scope };
      if (id === undefined) return { type: 'select', ...withScope };
      const object = parseObject(body);
      return object ? { type: 'select', object, ...withScope } : undefined;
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
      if (!svg?.success) return undefined;
      const { id: key, attrs, reload } = svg.data;
      return { type: 'svg', id: key, attrs, ...(reload ? { reload: true as const } : {}) };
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
    case 'refused':
      if (id === undefined) return body.reason === 'no-scene' ? { type: 'placeRefused' } : undefined;
      return { type: 'refused', id, reason: text(body.reason) ?? '' };
    case 'nodes': {
      if (body.active === false) return { type: 'nodes', active: false };
      const n = body.active === true ? nodesSchema.safeParse(body) : undefined;
      return n?.success ? { type: 'nodes', active: true, ...n.data } : undefined;
    }
    case 'delete': return id === undefined ? undefined : { type: 'delete', id };
    case 'arrow': {
      const from = pointSchema.safeParse(body.from), to = pointSchema.safeParse(body.to);
      return id !== undefined && from.success && to.success ? { type: 'arrow', id, from: from.data, to: to.data } : undefined;
    }
    case 'convert': {
      const convert = convertMessageSchema.safeParse(body);
      return convert.success ? { type: 'convert', ...convert.data } : undefined;
    }
    case 'menu': {
      const x = finite(body.x), y = finite(body.y);
      if (x === undefined || y === undefined) return undefined;
      return id === undefined ? { type: 'menu', x, y } : { type: 'menu', id, x, y };
    }
    case 'drop': {
      const name = text(body.name), mime = text(body.mime), data = text(body.data), x = finite(body.x), y = finite(body.y);
      if (name === undefined || mime === undefined || data === undefined || x === undefined || y === undefined) return undefined;
      if (!isDropName(name) || !DROP_MIME.test(mime) || data.length > MAX_DROP_BASE64 || !BASE64.test(data)) return undefined;
      return { type: 'drop', name, mime, data, x, y };
    }
    case 'rotate': {
      const rotate = rotateSchema.safeParse(body.rotate); // an id or an address, as a move names it
      return id !== undefined && id.length > 0 && rotate.success ? { type: 'rotate', id, rotate: rotate.data } : undefined;
    }
    case 'playing': return typeof body.playing === 'boolean' ? { type: 'playing', playing: body.playing } : undefined;
    case 'connect': {
      const c = connectSchema.safeParse(body);
      return c.success ? { type: 'connect', ...c.data } : undefined;
    }
    case 'selection': {
      const ids = idsSchema.safeParse(body.ids);
      return ids.success ? { type: 'selection', ids: ids.data } : undefined;
    }
    case 'moveMany': case 'resizeMany': case 'rotateMany': {
      const items = ITEMS_SCHEMAS[type].safeParse(body.items);
      return items.success ? { type, items: items.data } : undefined;
    }
    case 'place': {
      const p = placeSchema.safeParse(body);
      return p.success ? { type: 'place', ...p.data } : undefined;
    }
    case 'tool': {
      const t = toolKind.nullable().safeParse(body.tool);
      return t.success ? { type: 'tool', tool: t.data } : undefined;
    }
    case 'preview': {
      const state = canvasPreviewStateSchema.safeParse(body.state);
      return state.success ? { type: 'preview', state: state.data } : undefined;
    }
    default: return undefined;
  }
}

/** True when the film must reload after this message's edit (see `text`'s `rebind`, `svg`'s `reload`). */
export function canvasMessageNeedsReload(m: CanvasMessage): boolean {
  if (m.type === 'svg') return m.reload === true;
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

/** The undo menu's name for an edit of `count` objects: 'Move 2 Objects' (one object: 'Move'). */
export function pluralTitle(verb: string, count: number): string {
  return count === 1 ? verb : `${verb} ${count} Objects`;
}

/** The undo title of a rotateMany. */
const ROTATE_VERB = 'Rotate';

/** The setStyle for one member of a moveMany, resizeMany or rotateMany. */
function itemSetStyle(i: CanvasItem): Extract<EditOp, { op: 'setStyle' }> {
  const { id, rotate, ...box } = i;
  return { op: 'setStyle', args: { id, style: { ...styleArgsPx(box), ...(rotate === undefined ? {} : { rotate }) } } };
}

/** One member gives a plain setStyle; more give one batch (the parser caps them at MAX_BATCH_OPS). */
function itemsEditOp(verb: string, items: CanvasItem[]): EditOp {
  if (items.length === 1) return itemSetStyle(items[0]!);
  return { op: 'batch', args: { title: pluralTitle(verb, items.length), ops: items.map(itemSetStyle) } };
}

/**
 * A rotateMany's edit: as itemsEditOp, but one member is wrapped in a batch titled 'Rotate' when
 * its style title would read otherwise (a rotate with left/top reads 'Move').
 */
function rotateItemsEditOp(items: CanvasItem[]): EditOp {
  const op = itemsEditOp(ROTATE_VERB, items);
  if (op.op !== 'setStyle' || styleTitle(op.args.style) === ROTATE_VERB) return op;
  return { op: 'batch', args: { title: ROTATE_VERB, ops: [op] } };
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
    case 'rotate': return { op: 'setStyle', args: { id: m.id, style: { rotate: m.rotate } } };
    case 'moveMany': return itemsEditOp('Move', m.items);
    case 'resizeMany': return itemsEditOp('Resize', m.items);
    case 'rotateMany': return rotateItemsEditOp(m.items);
    default: return undefined;
  }
}
