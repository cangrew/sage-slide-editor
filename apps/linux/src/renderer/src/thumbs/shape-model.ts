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

/** The value an inline style declares for `prop`, when it is one of the theme tokens. */
function inlineToken(style: string | undefined, prop: string): string | undefined {
  const decl = (style ?? '').split(';').map((d) => d.split(':')).find(([k]) => k?.trim().toLowerCase() === prop);
  return decl ? tokenOf(decl.slice(1).join(':'))?.value : undefined;
}

/** A dash list as setSvgAttrs takes it: "none" when blank, undefined when not non-negative numbers. */
export function parseDash(text: string): string | undefined {
  const t = text.trim();
  if (t === '' || t.toLowerCase() === 'none') return 'none';
  const parts = t.split(/[\s,]+/).map((p) => p.replace(/px$/i, ''));
  return parts.every((p) => /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(p)) ? parts.map((p) => String(Number(p))).join(' ') : undefined;
}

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
