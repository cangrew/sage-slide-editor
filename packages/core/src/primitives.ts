// primitives.ts: HTML templates for the elements Direct Building inserts (text, box, ellipse, image).
// Every template is one root with class x-<kind>, data-a, data-made and inline absolute geometry.
// data-made records who made the element: 'app' (the GUI) or 'claude' (Claude's element tools).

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

function opening(tag: string, kind: PrimitiveKind, opts: TemplateOptions, style: string, extra = ''): string {
  const made = checkMade(opts.made ?? 'app');
  return `<${tag} class="x-${kind}" id="${escapeAttr(opts.id)}" data-a data-made="${made}"${extra} style="${escapeAttr(style)}">`;
}

/** The markup for a new element of `kind`, ready for insertElement. Throws on a bad kind, made, id, box or src. */
export function template(kind: PrimitiveKind, opts: TemplateOptions): string {
  checkStrings(opts);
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
