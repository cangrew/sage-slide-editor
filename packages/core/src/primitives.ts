// primitives.ts: HTML templates for the elements Direct Building inserts (text, box, ellipse, image, arrow).
// Every template is one root with class x-<kind>, data-a, data-made and inline absolute geometry.
// data-made records who made the element: 'app' (the GUI) or 'claude' (Claude's element tools).

import { sceneElements } from './html.ts';

export const PRIMITIVE_KINDS = ['text', 'box', 'ellipse', 'image'] as const;
export type PrimitiveKind = (typeof PRIMITIVE_KINDS)[number];

export const MADE_BY = ['app', 'claude'] as const;
export type MadeBy = (typeof MADE_BY)[number];

/** Stage geometry in CSS px, top-left origin. */
export interface PrimitiveBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TemplateOptions {
  id: string;
  box: PrimitiveBox;
  text?: string;
  src?: string;
  alt?: string;
  made?: MadeBy;
}

export const ARROW_HEADS = ['end', 'both', 'none'] as const;
export type ArrowHead = (typeof ARROW_HEADS)[number];

/** A stage point in CSS px. */
export interface ArrowPoint {
  x: number;
  y: number;
}

export interface ArrowSpec {
  from: ArrowPoint;
  to: ArrowPoint;
  head: ArrowHead;
  width: number;
}

export interface ArrowTemplateOptions {
  id: string;
  from: ArrowPoint;
  to: ArrowPoint;
  head?: ArrowHead;
  width?: number;
  made?: MadeBy;
}

/** The generated geometry of an arrow: its stage box, local viewBox and inner shaft and head markup. */
export interface ArrowParts {
  box: PrimitiveBox;
  viewBox: string;
  inner: string;
}

const SHAPE_STYLE = 'background:var(--panel);border:2px solid var(--line)';
/** The largest |x|, |y|, w or h a primitive box may carry, in stage px. */
const MAX_COORD = 1e6;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp)[;,]/i;
const DOT_DOT = /^(\.|%2e){2}$/i;

const escapeText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string): string => escapeText(s).replace(/"/g, '&quot;');

const inRange = (v: number): boolean => Number.isFinite(v) && Math.abs(v) <= MAX_COORD;

function geometry(box: PrimitiveBox): string {
  const { x, y, w, h } = box;
  if (![x, y, w, h].every(inRange) || w < 0 || h < 0) {
    throw new Error(`primitive box must have finite x, y, w and h within ${MAX_COORD}, with w and h not negative: ${JSON.stringify(box)}`);
  }
  return `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
}

function checkMade(made: unknown): MadeBy {
  if (!(MADE_BY as readonly unknown[]).includes(made)) throw new Error(`unknown made ${JSON.stringify(made)}: expected 'app' or 'claude'`);
  return made as MadeBy;
}

function checkStrings(opts: TemplateOptions): void {
  if (typeof opts.id !== 'string' || !/^\S+$/.test(opts.id)) throw new Error(`primitive id must be a non-empty string with no whitespace: ${JSON.stringify(opts.id)}`);
  for (const key of ['text', 'src', 'alt'] as const) {
    if (opts[key] !== undefined && typeof opts[key] !== 'string') throw new Error(`primitive ${key} must be a string: ${JSON.stringify(opts[key])}`);
  }
}

/** True for a relative assets/ path with no '..' segment, or a data:image/(png|jpeg|gif|webp) URL. */
function isSafeSrc(src: string): boolean {
  if (CONTROL_CHARS.test(src) || src.includes('\\')) return false;
  if (DATA_IMAGE.test(src)) return true;
  if (!src.startsWith('assets/')) return false;
  const path = src.split(/[?#]/)[0]!;
  return !path.split('/').some((seg) => DOT_DOT.test(seg));
}

function checkSrc(src: string | undefined): string {
  if (!src) throw new Error('an image primitive needs a src');
  if (!isSafeSrc(src)) throw new Error(`image src must be a relative assets/ path or a data:image URL: ${JSON.stringify(src)}`);
  return src;
}

const MIN_ARROW_WIDTH = 1;
const MAX_ARROW_WIDTH = 24;
const DEFAULT_ARROW_WIDTH = 2;
const MIN_ARROW_PAD = 12;
const MIN_HEAD_LENGTH = 10;

/** Rounds to hundredths so generated numbers are short and read back exactly. */
const round = (v: number): number => Math.round(v * 100) / 100 || 0;

function checkArrow(from: ArrowPoint, to: ArrowPoint, head: unknown, width: unknown): void {
  if (![from?.x, from?.y, to?.x, to?.y].every((v) => typeof v === 'number' && inRange(v))) {
    throw new Error(`arrow point must have finite x and y within ${MAX_COORD}: ${JSON.stringify({ from, to })}`);
  }
  if (!(ARROW_HEADS as readonly unknown[]).includes(head)) throw new Error(`unknown arrow head ${JSON.stringify(head)}: expected ${ARROW_HEADS.join(', ')}`);
  if (typeof width !== 'number' || !(width >= MIN_ARROW_WIDTH && width <= MAX_ARROW_WIDTH)) {
    throw new Error(`arrow width must be between ${MIN_ARROW_WIDTH} and ${MAX_ARROW_WIDTH}: ${JSON.stringify(width)}`);
  }
}

/** A head triangle with its tip at `tip`, pointing along the unit vector (ux, uy). */
function headPath(tip: ArrowPoint, ux: number, uy: number, len: number): string {
  const bx = tip.x - ux * len;
  const by = tip.y - uy * len;
  const half = len / 2;
  const pts = [[tip.x, tip.y], [bx - uy * half, by + ux * half], [bx + uy * half, by - ux * half]];
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${round(x!)} ${round(y!)}`).join(' ');
  return `<path class="head" d="${d} Z" fill="currentColor"/>`;
}

/** The box, viewBox and inner markup of an arrow from `from` to `to`. Pure; throws on bad input. */
export function arrowParts(from: ArrowPoint, to: ArrowPoint, { head, width }: { head: ArrowHead; width: number }): ArrowParts {
  checkArrow(from, to, head, width);
  // Round the inputs first so every derived number comes from points readArrow can recover exactly.
  const f = { x: round(from.x), y: round(from.y) };
  const t = { x: round(to.x), y: round(to.y) };
  const pad = Math.max(3 * width, MIN_ARROW_PAD);
  const x = round(Math.min(f.x, t.x) - pad);
  const y = round(Math.min(f.y, t.y) - pad);
  const box = { x, y, w: round(Math.abs(t.x - f.x) + 2 * pad), h: round(Math.abs(t.y - f.y) + 2 * pad) };
  const a = { x: round(f.x - x), y: round(f.y - y) };
  const b = { x: round(t.x - x), y: round(t.y - y) };
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len === 0) throw new Error('an arrow of zero length is refused');
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const headLen = Math.min(Math.max(4 * width, MIN_HEAD_LENGTH), len / 2);
  const cutEnd = head === 'none' ? 0 : headLen;
  const cutStart = head === 'both' ? headLen : 0;
  const shaft = `<line class="shaft" x1="${round(a.x + ux * cutStart)}" y1="${round(a.y + uy * cutStart)}" x2="${round(b.x - ux * cutEnd)}" y2="${round(b.y - uy * cutEnd)}" stroke="currentColor" stroke-width="${width}" stroke-linecap="round"/>`;
  const heads = [head !== 'none' ? headPath(b, ux, uy, headLen) : '', head === 'both' ? headPath(a, -ux, -uy, headLen) : ''];
  return { box, viewBox: `0 0 ${box.w} ${box.h}`, inner: shaft + heads.join('') };
}

function arrowTemplate(opts: ArrowTemplateOptions): string {
  const head = opts.head ?? 'end';
  const parts = arrowParts(opts.from, opts.to, { head, width: opts.width ?? DEFAULT_ARROW_WIDTH });
  const style = `${geometry(parts.box)};overflow:visible;color:var(--ink)`;
  return `${opening('svg', 'arrow', opts, style, ` data-head="${head}" viewBox="${parts.viewBox}"`)}${parts.inner}</svg>`;
}

const styleNumber = (style: string, prop: string): number | null => {
  const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*(-?[\\d.]+)px`).exec(style);
  return m ? Number(m[1]) : null;
};

/** The local endpoints (head tips, or shaft ends where there is no head) and the shaft width. */
function localPoints(inner: string, head: ArrowHead): { a: ArrowPoint; b: ArrowPoint; width: number } | null {
  const line = sceneElements(inner).find((e) => e.attrs.get('class') === 'shaft');
  const tips = [...inner.matchAll(/class="head" d="M(-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
  if (!line) return null;
  const n = (k: string): number => Number(line.attrs.get(k));
  const a = head === 'both' ? tips[1] : { x: n('x1'), y: n('y1') };
  const b = head === 'none' ? { x: n('x2'), y: n('y2') } : tips[0];
  return a && b ? { a, b, width: n('stroke-width') } : null;
}

/** The arrow an x-arrow element's markup describes, or null when it is not an arrow or its inside
 * no longer matches what arrowParts generates (it was hand edited). Left and top may have moved. */
export function readArrow(html: string): ArrowSpec | null {
  const root = sceneElements(html).find((e) => e.parent === -1);
  if (!root || root.tag !== 'svg' || !root.attrs.get('class')?.split(/\s+/).includes('x-arrow')) return null;
  const head = root.attrs.get('data-head') as ArrowHead;
  const left = styleNumber(root.attrs.get('style') ?? '', 'left');
  const top = styleNumber(root.attrs.get('style') ?? '', 'top');
  const { startTag, endTag } = root.loc;
  if (left === null || top === null || !endTag || !(ARROW_HEADS as readonly string[]).includes(head)) return null;
  const inner = html.slice(startTag!.endOffset, endTag.startOffset);
  const local = localPoints(inner, head);
  if (!local) return null;
  const spec = { from: { x: round(left + local.a.x), y: round(top + local.a.y) }, to: { x: round(left + local.b.x), y: round(top + local.b.y) }, head, width: local.width };
  try {
    const parts = arrowParts(spec.from, spec.to, spec);
    return parts.inner === inner && parts.viewBox === root.attrs.get('viewBox') ? spec : null;
  } catch {
    return null;
  }
}

function opening(tag: string, kind: PrimitiveKind | 'arrow', opts: TemplateOptions | ArrowTemplateOptions, style: string, extra = ''): string {
  const made = checkMade(opts.made ?? 'app');
  return `<${tag} class="x-${kind}" id="${escapeAttr(opts.id)}" data-a data-made="${made}"${extra} style="${escapeAttr(style)}">`;
}

/** The markup for a new element of `kind`, ready for insertElement. Throws on a bad kind, made, id, box or src. */
export function template(kind: 'arrow', opts: ArrowTemplateOptions): string;
export function template(kind: PrimitiveKind, opts: TemplateOptions): string;
export function template(kind: PrimitiveKind | 'arrow', opts: TemplateOptions | ArrowTemplateOptions): string {
  checkStrings(opts as TemplateOptions);
  if (kind === 'arrow') return arrowTemplate(opts as ArrowTemplateOptions);
  if (!('box' in opts)) throw new Error(`a ${kind} primitive needs a box`);
  const geo = geometry(opts.box);
  switch (kind) {
    case 'text':
      return `${opening('div', kind, opts, geo)}${escapeText(opts.text ?? '')}</div>`;
    case 'box':
      return `${opening('div', kind, opts, `${geo};${SHAPE_STYLE};border-radius:12px`)}</div>`;
    case 'ellipse':
      return `${opening('div', kind, opts, `${geo};${SHAPE_STYLE};border-radius:50%`)}</div>`;
    case 'image': {
      const extra = ` src="${escapeAttr(checkSrc(opts.src))}" alt="${escapeAttr(opts.alt ?? '')}"`;
      return opening('img', kind, opts, `${geo};object-fit:contain`, extra);
    }
    default:
      throw new Error(`unknown primitive kind ${JSON.stringify(kind)}: expected ${PRIMITIVE_KINDS.join(', ')}`);
  }
}
