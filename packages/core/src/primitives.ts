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

const escapeText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string): string => escapeText(s).replace(/"/g, '&quot;');

function geometry(box: PrimitiveBox): string {
  const { x, y, w, h } = box;
  if (![x, y, w, h].every(Number.isFinite)) throw new Error(`primitive box must have finite x, y, w and h: ${JSON.stringify(box)}`);
  return `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
}

function checkMade(made: unknown): MadeBy {
  if (!(MADE_BY as readonly unknown[]).includes(made)) throw new Error(`unknown made ${JSON.stringify(made)}: expected 'app' or 'claude'`);
  return made as MadeBy;
}

function opening(tag: string, kind: PrimitiveKind, opts: TemplateOptions, style: string, extra = ''): string {
  const made = checkMade(opts.made ?? 'app');
  return `<${tag} class="x-${kind}" id="${escapeAttr(opts.id)}" data-a data-made="${made}"${extra} style="${escapeAttr(style)}">`;
}

/** The markup for a new element of `kind`, ready for insertElement. Throws on a bad kind, made, box or missing src. */
export function template(kind: PrimitiveKind, opts: TemplateOptions): string {
  const geo = geometry(opts.box);
  switch (kind) {
    case 'text':
      return `${opening('div', kind, opts, geo)}${escapeText(opts.text ?? '')}</div>`;
    case 'box':
      return `${opening('div', kind, opts, `${geo};${SHAPE_STYLE};border-radius:12px`)}</div>`;
    case 'ellipse':
      return `${opening('div', kind, opts, `${geo};${SHAPE_STYLE};border-radius:50%`)}</div>`;
    case 'image': {
      if (!opts.src) throw new Error('an image primitive needs a src');
      const extra = ` src="${escapeAttr(opts.src)}" alt="${escapeAttr(opts.alt ?? '')}"`;
      return opening('img', kind, opts, `${geo};object-fit:contain`, extra);
    }
    default:
      throw new Error(`unknown primitive kind ${JSON.stringify(kind)}: expected ${PRIMITIVE_KINDS.join(', ')}`);
  }
}
