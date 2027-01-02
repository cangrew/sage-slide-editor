// Canvas overlay messages (packages/engine/src/canvas.js) and the models they carry (the canvas
// half of Inspector.swift). The overlay posts `{kind: 'canvas', type, ...}` bodies; this parses
// them and says which source edit each asks for.

import { z } from 'zod';
import { styleArgsPx, styleArgsSchema, type EditOp, type StyleArgs } from './edit-protocol.ts';
import { isObject } from './json.ts';

/** A box in the canvas web view's coordinates (CSS px, top-left origin). */
export interface CanvasRect {
  x: number;
  y: number;
  w: number;
  h: number;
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
  connector: null;
  /** A text or tspan with no parts: its text as the drawing shows it (what the Content field retypes). */
  text?: string | undefined;
  /** A text or tspan: its computed text-anchor (inherited or styled), as the drawing lays it out. */
  anchor?: string | undefined;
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
  /** Under opts.build: its class attribute ('' when none). */
  cls?: string;
  /** Under opts.build: its data-made ('app' or 'claude'); absent when it has none. */
  made?: string;
  /** Under opts.build: its computed paint. */
  paint?: CanvasPaint;
  /** Under opts.build: the id of its .scene; absent outside a scene. */
  root?: string;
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
  | { type: 'refused'; id: string; reason: CanvasRefusal }
  /** Building: Delete or Backspace asked to delete the selected object. */
  | { type: 'delete'; id: string }
  /** The film started or stopped playing: the overlay stepped aside or came back. */
  | { type: 'playing'; playing: boolean };

/** Why the canvas refused an in-place edit ('other' for a reason this build does not know). */
export type CanvasRefusal = 'block-children' | 'svg-text-parts' | 'svg-text-rotated' | 'other';
const REFUSALS: readonly CanvasRefusal[] = ['block-children', 'svg-text-parts', 'svg-text-rotated'];

/** The status line for a refused in-place edit. */
export function canvasRefusalStatus(id: string, reason: CanvasRefusal): string {
  const name = describeCanvasObject(id);
  switch (reason) {
    case 'block-children': return `${name} holds other blocks: click it again to select the text inside, or double-click the text.`;
    case 'svg-text-parts': return `${name} holds tspan parts: select a part to retype it.`;
    case 'svg-text-rotated': return `${name} is rotated or follows a path: retype it in the Shape inspector's Content field.`;
    case 'other': return `${name} cannot be edited in place.`;
  }
}

// The page runs talk JS, so a message's id and position and a text message's html are bounded.
export const CANVAS_MAX_KEY = 1024;
export const CANVAS_MAX_HTML = 256 * 1024;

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
  truncated: z.boolean(), axisAligned: z.boolean(), textEditable: z.boolean(), connector: z.null(),
  text: z.string().max(SVG_MAX_VALUE).optional(),
  anchor: z.string().max(SVG_MAX_KIND).optional(),
});
/** Counts the attrs before the schema parses them, so a huge attrs object costs no parsing work. */
const attrsFit = (svg: unknown): boolean =>
  isObject(svg) && isObject(svg.attrs) && Object.keys(svg.attrs).length <= SVG_MAX_ATTRS;
const paintSchema = z.object({
  fill: z.string(), borderWidth: z.number(), borderStyle: z.string(), borderColor: z.string(), radius: z.number().nullable(), opacity: z.number(),
});
const stackSchema = z.array(z.object({ id: z.string().nullable(), z: z.union([z.number(), z.literal('auto')]), position: z.string() }));
const objectSchema = z.object({
  id: z.string(), tag: z.string(), left: z.number(), top: z.number(), width: z.number(), height: z.number(), fontSize: z.number(),
  movable: z.boolean(), editable: z.boolean(),
  html: z.string().nullish(), src: z.string().nullish(), rect: rectSchema.nullish(), text: textInfoSchema.nullish(),
  cls: z.string().nullish(), made: z.string().nullish(), paint: paintSchema.nullish(), root: z.string().nullish(),
});
const textStateSchema = z.object({
  id: z.string(), bold: z.boolean(), italic: z.boolean(), underline: z.boolean(), color: z.string(), range: z.boolean(),
});

const finite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const capped = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.length <= max ? v : undefined);
const refusal = (v: unknown): CanvasRefusal => REFUSALS.find((r) => r === v) ?? 'other';

function parseObject(body: Record<string, unknown>): CanvasObject | undefined {
  const r = objectSchema.safeParse(body);
  if (!r.success) return undefined;
  const { html, src, rect, text: info, cls, made, paint, root, ...rest } = r.data;
  // A malformed or oversized svg block is dropped; the selection itself still stands.
  const svg = body.svg == null || !attrsFit(body.svg) ? undefined : svgInfoSchema.safeParse(body.svg);
  return {
    ...rest,
    ...(cls != null ? { cls } : {}),
    ...(made != null ? { made } : {}),
    ...(paint != null ? { paint } : {}),
    ...(root != null ? { root } : {}),
    ...(html != null ? { html } : {}),
    ...(src != null ? { src } : {}),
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
  // An id over the key cap (or not a string) drops the message rather than reading as absent.
  const id = capped(body.id, CANVAS_MAX_KEY);
  if (body.id != null && id === undefined) return undefined;
  const position = capped(body.position, CANVAS_MAX_KEY);
  if (body.position != null && position === undefined) return undefined;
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
    case 'text': {
      const html = capped(body.html, CANVAS_MAX_HTML);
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
    case 'refused': return id === undefined ? undefined : { type: 'refused', id, reason: refusal(body.reason) };
    case 'delete': return id === undefined ? undefined : { type: 'delete', id };
    case 'playing': return typeof body.playing === 'boolean' ? { type: 'playing', playing: body.playing } : undefined;
    default: return undefined;
  }
}

/** True when the film must reload after this message's edit (see `text`'s `rebind`). */
export function canvasMessageNeedsReload(m: CanvasMessage): boolean {
  return m.type === 'text' ? m.rebind : m.type === 'rebind';
}

const positionOf = (m: { position?: string }): { position?: string } => (m.position === undefined ? {} : { position: m.position });

/** The source edit a canvas change asks for. */
export function canvasMessageEditOp(m: CanvasMessage): EditOp | undefined {
  switch (m.type) {
    case 'move': return { op: 'setStyle', args: { id: m.id, style: styleArgsPx({ left: m.left, top: m.top, ...positionOf(m) }) } };
    case 'resize':
      return { op: 'setStyle', args: { id: m.id, style: styleArgsPx({ left: m.left, top: m.top, width: m.width, height: m.height, ...positionOf(m) }) } };
    case 'text': return { op: 'setText', args: { id: m.id, html: m.html } };
    case 'style': return { op: 'setStyle', args: { id: m.id, style: m.style } };
    default: return undefined;
  }
}
