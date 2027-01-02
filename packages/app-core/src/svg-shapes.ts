// SVG shape templates for Insert > Shape in Drawing: the tag, attrs and text of one insertSvgElement
// part. Paint is copied from a neighbouring part (values core's allowlist would refuse fall back to
// defaults), and who made the part is written as data-made. The id comes from talk.compose. As in
// setSvgAttrs, a hex paint is an attribute and a var() token goes to inline style.

export type ShapeKind = 'rect' | 'roundRect' | 'ellipse' | 'line' | 'arrow' | 'text';
export type ShapeMade = 'app' | 'claude';
export type ShapeAttrs = Readonly<Record<string, number | string>>;

/** A box in the drawing's user units. For a line or arrow, width and height keep the drag's sign:
 *  it runs from (x, y) to (x + width, y + height). */
export interface ShapeBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The computed paint of a neighbouring part, as the canvas reports it. */
export interface ShapePaint {
  fill?: string;
  stroke?: string;
  strokeWidth?: number | string;
}

export interface ShapeOptions {
  id: string;
  box: ShapeBox;
  paint?: ShapePaint;
  made?: ShapeMade;
  /** Text content, for kind text (default "Text"). */
  text?: string;
  /** Font size, for kind text (default 16). */
  fontSize?: number;
}

/** What insertSvgElement takes, less the parent and index. */
export interface ShapeTemplate {
  tag: string;
  attrs: ShapeAttrs;
  /** Inline style properties: fill or stroke when the paint is a var() token. */
  style?: Readonly<Record<string, string>>;
  text?: string;
}

const KINDS: ReadonlySet<string> = new Set(['rect', 'roundRect', 'ellipse', 'line', 'arrow', 'text']);
const ID = /^[A-Za-z_][\w-]*$/;
const PAINT = /^(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|var\(--[\w-]+\)|none|currentColor)$/;
const DEFAULT_STROKE_WIDTH = 2;
const DEFAULT_FONT_SIZE = 16;
const DEFAULT_TEXT = 'Text';
/** The largest box coordinate or size, in user units, so no attr or d number can overflow. */
const MAX_COORD = 1e6;
const MAX_STROKE_WIDTH = 1000;
const MIN_FONT_SIZE = 1;
const MAX_FONT_SIZE = 1000;
const MAX_TEXT = 10_000;
/** A rounded rect's corner radius, as a share of its shorter side. */
const CORNER_SHARE = 0.15;
/** Lifts the baseline so the text sits centred on the box (no dominant-baseline in the allowlist). */
const BASELINE_SHARE = 0.35;
/** The arrow head is this many stroke widths long, and half as wide, at most half the shaft. */
const HEAD_PER_STROKE = 5;

const round = (n: number): number => Math.round(n * 100) / 100 || 0;
/** An opaque rgb() or rgba() colour, the way getComputedStyle reports one. */
const RGB = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*1(?:\.0*)?\s*)?\)$/;
const WIDTH = /^\d+(?:\.\d+)?(?:px)?$/;
/** rgb(r, g, b) as #rrggbb, so it passes the hex-only allowlist; anything else unchanged. */
function hexOf(v: string): string {
  const channels = RGB.exec(v)?.slice(1).map(Number);
  if (channels === undefined || channels.some((c) => c > 255)) return v;
  return `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}
const paintOf = (v: string | undefined): string | undefined => {
  const c = v === undefined ? undefined : hexOf(v.trim());
  return c !== undefined && PAINT.test(c) ? c : undefined;
};
const visible = (v: string | undefined): string | undefined => (paintOf(v) === 'none' ? undefined : paintOf(v));
function widthOf(p: ShapePaint): number {
  const w = typeof p.strokeWidth === 'string' && WIDTH.test(p.strokeWidth.trim()) ? parseFloat(p.strokeWidth) : p.strokeWidth;
  return typeof w === 'number' && Number.isFinite(w) && w > 0 && w <= MAX_STROKE_WIDTH ? round(w) : DEFAULT_STROKE_WIDTH;
}

/** The geometry attrs of `kind` for `box`; closed shapes normalise a box dragged up or left. */
export function boxAttrs(kind: ShapeKind, box: ShapeBox): ShapeAttrs {
  const x = Math.min(box.x, box.x + box.width), y = Math.min(box.y, box.y + box.height);
  const w = Math.abs(box.width), h = Math.abs(box.height);
  switch (kind) {
    case 'rect': return { x: round(x), y: round(y), width: round(w), height: round(h) };
    case 'roundRect': {
      const r = round(Math.min(w, h) * CORNER_SHARE);
      return { ...boxAttrs('rect', box), rx: r, ry: r };
    }
    case 'ellipse': return { cx: round(x + w / 2), cy: round(y + h / 2), rx: round(w / 2), ry: round(h / 2) };
    case 'line': case 'arrow':
      return { x1: round(box.x), y1: round(box.y), x2: round(box.x + box.width), y2: round(box.y + box.height) };
    case 'text': return { x: round(x + w / 2), y: round(y + h / 2) };
  }
}

/** One path: the shaft from the drag's start to its end, then an open head at the end. */
function arrowPath(box: ShapeBox, strokeWidth: number): string {
  const len = Math.hypot(box.width, box.height);
  const [ux, uy] = len > 0 ? [box.width / len, box.height / len] : [1, 0];
  const head = Math.min(strokeWidth * HEAD_PER_STROKE, len / 2), half = head / 2;
  const ex = box.x + box.width, ey = box.y + box.height, bx = ex - ux * head, by = ey - uy * head;
  const pt = (px: number, py: number): string => `${round(px)} ${round(py)}`;
  return `M${pt(box.x, box.y)}L${pt(ex, ey)}M${pt(bx + uy * half, by - ux * half)}L${pt(ex, ey)}L${pt(bx - uy * half, by + ux * half)}`;
}

function checkArgs(kind: ShapeKind, opts: ShapeOptions): void {
  if (!KINDS.has(kind)) throw new Error(`unknown shape kind ${JSON.stringify(kind)}`);
  if (typeof opts.id !== 'string' || !ID.test(opts.id)) throw new Error(`bad shape id ${JSON.stringify(opts.id)}`);
  const { x, y, width, height } = opts.box;
  if (![x, y, width, height].every((v) => Number.isFinite(v) && Math.abs(v) <= MAX_COORD)) {
    throw new Error(`the shape box needs finite numbers within ${MAX_COORD}`);
  }
  const { text, fontSize } = opts;
  if (text !== undefined && (typeof text !== 'string' || text.length > MAX_TEXT)) throw new Error(`text must be a string of at most ${MAX_TEXT} characters`);
  if (fontSize !== undefined && !(Number.isFinite(fontSize) && fontSize >= MIN_FONT_SIZE && fontSize <= MAX_FONT_SIZE)) {
    throw new Error(`font size must be between ${MIN_FONT_SIZE} and ${MAX_FONT_SIZE}`);
  }
  if (opts.made !== undefined && opts.made !== 'app' && opts.made !== 'claude') throw new Error(`made must be app or claude, not ${JSON.stringify(opts.made)}`);
}

/** Moves var() fill and stroke out of the attrs into inline style, the way setSvgAttrs writes them. */
function withStyle(tag: string, all: ShapeAttrs, text?: string): ShapeTemplate {
  const isToken = (k: string): boolean => (k === 'fill' || k === 'stroke') && String(all[k]).startsWith('var(');
  const attrs = Object.fromEntries(Object.entries(all).filter(([k]) => !isToken(k)));
  const style = Object.fromEntries(Object.entries(all).filter(([k]) => isToken(k)).map(([k, v]) => [k, String(v)]));
  return { tag, attrs, ...(Object.keys(style).length > 0 ? { style } : {}), ...(text !== undefined ? { text } : {}) };
}

/** The insertSvgElement part for `kind`: geometry from the box, paint from the neighbour, data-made last. */
export function shapeTemplate(kind: ShapeKind, opts: ShapeOptions): ShapeTemplate {
  checkArgs(kind, opts);
  const p = opts.paint ?? {}, made = opts.made ?? 'app', id = opts.id;
  const strokeWidth = widthOf(p), ink = visible(p.stroke) ?? visible(p.fill) ?? 'currentColor';
  if (kind === 'text') {
    const size = opts.fontSize !== undefined ? round(opts.fontSize) : DEFAULT_FONT_SIZE;
    const at = boxAttrs('text', opts.box);
    const attrs = { id, x: at.x!, y: round(Number(at.y) + size * BASELINE_SHARE), 'font-size': size, 'text-anchor': 'middle' };
    return withStyle('text', { ...attrs, fill: visible(p.fill) ?? ink, 'data-made': made }, opts.text ?? DEFAULT_TEXT);
  }
  if (kind === 'line' || kind === 'arrow') {
    const geometry = kind === 'line' ? boxAttrs('line', opts.box) : { d: arrowPath(opts.box, strokeWidth) };
    const join: ShapeAttrs = kind === 'arrow' ? { 'stroke-linejoin': 'round' } : {};
    const attrs = { id, ...geometry, fill: 'none', stroke: ink, 'stroke-width': strokeWidth, 'stroke-linecap': 'round', ...join };
    return withStyle(kind === 'line' ? 'line' : 'path', { ...attrs, 'data-made': made });
  }
  const fill = paintOf(p.fill) ?? 'none', stroke = paintOf(p.stroke);
  // A closed shape with neither fill nor stroke would be invisible, so it takes the default stroke.
  const edge = stroke === undefined || (stroke === 'none' && fill === 'none') ? 'currentColor' : stroke;
  const paint = { fill, stroke: edge, 'stroke-width': strokeWidth };
  return withStyle(kind === 'ellipse' ? 'ellipse' : 'rect', { id, ...boxAttrs(kind, opts.box), ...paint, 'data-made': made });
}
