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
  | { type: 'refused'; id: string; reason: string }
  /** Building: Delete or Backspace asked to delete the selected object. */
  | { type: 'delete'; id: string }
  /** Building: a right-click at stage point (x, y) selected #id (absent: nothing); show a menu. */
  | { type: 'menu'; id?: string; x: number; y: number }
  /** Building: an image file dropped at stage point (x, y); data is base64, at most MAX_DROP_BYTES. */
  | { type: 'drop'; name: string; mime: string; data: string; x: number; y: number }
  /** Building: an arrow endpoint drag ended; from and to are stage px. The Linux host edits it with setArrow. */
  | { type: 'arrow'; id: string; from: CanvasPoint; to: CanvasPoint }
  /** The film started or stopped playing: the overlay stepped aside or came back. */
  | { type: 'playing'; playing: boolean };

const pointSchema = z.object({ x: z.number(), y: z.number() });
const rectSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const textInfoSchema = z.object({
  bold: z.boolean(), italic: z.boolean(), underline: z.boolean(), color: z.string(), align: z.string(), family: z.string(),
});
const paintSchema = z.object({
  fill: z.string(), borderWidth: z.number(), borderStyle: z.string(), borderColor: z.string(), radius: z.number().nullable(), opacity: z.number(),
});
const stackSchema = z.array(z.object({ id: z.string().nullable(), z: z.union([z.number(), z.literal('auto')]), position: z.string() }));
const objectSchema = z.object({
  id: z.string(), tag: z.string(), left: z.number(), top: z.number(), width: z.number(), height: z.number(), fontSize: z.number(),
  movable: z.boolean(), editable: z.boolean(),
  html: z.string().nullish(), src: z.string().nullish(), alt: z.string().nullish(), rect: rectSchema.nullish(), text: textInfoSchema.nullish(),
  cls: z.string().nullish(), made: z.string().nullish(), paint: paintSchema.nullish(), root: z.string().nullish(),
});
const textStateSchema = z.object({
  id: z.string(), bold: z.boolean(), italic: z.boolean(), underline: z.boolean(), color: z.string(), range: z.boolean(),
});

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
  const { html, src, alt, rect, text: info, cls, made, paint, root, ...rest } = r.data;
  return {
    ...rest,
    ...(cls != null ? { cls } : {}),
    ...(made != null ? { made } : {}),
    ...(paint != null ? { paint } : {}),
    ...(root != null ? { root } : {}),
    ...(html != null ? { html } : {}),
    ...(src != null ? { src } : {}),
    ...(alt != null ? { alt } : {}),
    ...(rect != null ? { rect } : {}),
    ...(info != null ? { text: info } : {}),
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
    case 'arrow': {
      const from = pointSchema.safeParse(body.from), to = pointSchema.safeParse(body.to);
      return id !== undefined && from.success && to.success ? { type: 'arrow', id, from: from.data, to: to.data } : undefined;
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
