// safe-html.ts: an allowlist checker for markup that the op path writes into a talk
// (pasted elements, inserted SVG files). Anything not on the lists is refused by name.
import { parseFragment, type DefaultTreeAdapterTypes as P5 } from 'parse5';

export type SafeHtmlMode = 'element' | 'svg-file';
export type SafeHtmlResult = { ok: true } | { code: 'unsafe-html'; detail: string };

const HTML_TAGS = [
  'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'img', 'figure', 'figcaption',
  'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'colgroup', 'col',
  'br', 'b', 'i', 'em', 'strong', 'code', 'pre', 'sup', 'sub', 'small',
];
const SVG_TAGS = [
  'svg', 'g', 'path', 'line', 'polyline', 'polygon', 'rect', 'circle', 'ellipse', 'text', 'tspan', 'defs',
  'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'use', 'title', 'desc',
];
const HTML_NS = 'http://www.w3.org/1999/xhtml';
const SVG_NS = 'http://www.w3.org/2000/svg';
// A tag is safe only in its own namespace: an HTML <title> is RCDATA to parse5 but live markup elsewhere.
const SAFE_TAGS = new Map([[HTML_NS, new Set(HTML_TAGS)], [SVG_NS, new Set(SVG_TAGS)]]);

const COMMON_ATTRS = ['id', 'class', 'style', 'role', 'alt', 'title', 'width', 'height', 'colspan', 'rowspan'];
const SVG_ATTRS = [
  'xmlns', 'xmlns:xlink', 'version', 'viewBox', 'preserveAspectRatio', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
  'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'dx', 'dy', 'd', 'points', 'pathLength', 'transform', 'offset',
  'fill', 'fill-opacity', 'fill-rule', 'clip-rule', 'stroke', 'stroke-width', 'stroke-opacity',
  'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit',
  'opacity', 'stop-color', 'stop-opacity', 'gradientUnits', 'gradientTransform', 'spreadMethod',
  'clip-path', 'clipPathUnits', 'mask', 'maskUnits', 'maskContentUnits', 'vector-effect', 'visibility',
  'display', 'font-size', 'font-family', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor',
  'dominant-baseline', 'xml:space',
];
const URL_ATTRS = new Set(['src', 'href', 'xlink:href']);
const SAFE_ATTRS = new Set([...COMMON_ATTRS, ...SVG_ATTRS, ...URL_ATTRS]);

const ASSET_URL = /^assets\/[\w\-./]+$/;
const FRAGMENT_URL = /^#[\w\-.:]*$/;
const DATA_IMAGE_URL = /^data:image\/(png|jpeg|gif|webp)[;,]/i;
const STYLE_DANGERS = ['url(javascript:', 'expression(', '@import'];

const refuse = (detail: string): SafeHtmlResult => ({ code: 'unsafe-html', detail });

/** True when `name` is on the attribute allowlist (data-* and aria-* included). */
function isSafeAttrName(name: string): boolean {
  return SAFE_ATTRS.has(name) || /^(data|aria)-[\w\-.]*$/.test(name);
}

/** True for a relative assets/ path without `..`, a #fragment, or a raster data: image. */
export function isSafeUrl(url: string): boolean {
  if (FRAGMENT_URL.test(url) || DATA_IMAGE_URL.test(url)) return true;
  return ASSET_URL.test(url) && !url.split('/').includes('..');
}

/** The first dangerous construct in an inline style, or null. CSS escapes are refused outright. */
export function styleDanger(css: string): string | null {
  if (css.includes('\\')) return 'a CSS escape';
  const flat = css.toLowerCase().replace(/\/\*[\s\S]*?\*\//g, '').replace(/[\s'"]/g, '');
  return STYLE_DANGERS.find((d) => flat.includes(d)) ?? null;
}

function checkAttr(tag: string, name: string, value: string): SafeHtmlResult {
  if (!isSafeAttrName(name)) return refuse(`attribute ${name} on <${tag}>`);
  if (URL_ATTRS.has(name) && !isSafeUrl(value)) return refuse(`${name}="${value}" on <${tag}>`);
  const danger = name === 'style' ? styleDanger(value) : null;
  return danger ? refuse(`style with ${danger} on <${tag}>`) : { ok: true };
}

function checkElement(el: P5.Element): SafeHtmlResult {
  if (!SAFE_TAGS.get(el.namespaceURI)?.has(el.tagName)) return refuse(`<${el.tagName}>`);
  for (const a of el.attrs) {
    const r = checkAttr(el.tagName, a.prefix ? `${a.prefix}:${a.name}` : a.name, a.value);
    if (!('ok' in r)) return r;
  }
  return checkChildren(el);
}

function checkChildren(node: P5.ParentNode): SafeHtmlResult {
  for (const c of node.childNodes) {
    if (!('tagName' in c)) continue;
    const r = checkElement(c as P5.Element);
    if (!('ok' in r)) return r;
  }
  return { ok: true };
}

/** Check that `html` holds only allowlisted tags, attributes, URLs and style values.
 * 'svg-file' mode also refuses any DOCTYPE: an XML parser would expand its entities and apply its
 * ATTLIST defaults, which parse5 never sees. */
export function checkFragment(html: string, mode: SafeHtmlMode): SafeHtmlResult {
  if (mode === 'svg-file' && /<!(DOCTYPE|ENTITY)/i.test(html)) {
    return refuse(/<!ENTITY/i.test(html) ? 'DOCTYPE with ENTITY' : 'DOCTYPE');
  }
  return checkChildren(parseFragment(html));
}
