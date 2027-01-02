// safe-html.ts: an allowlist checker for markup that the op path writes into a talk
// (pasted elements, inserted SVG files). Anything not on the lists is refused by name.
import { parseFragment, Tokenizer, type DefaultTreeAdapterTypes as P5, type Token } from 'parse5';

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
// Attributes whose value may hold a CSS url(...) reference, as style does.
const PAINT_URL_ATTRS = new Set(['fill', 'stroke', 'mask', 'clip-path']);
const SAFE_ATTRS = new Set([...COMMON_ATTRS, ...SVG_ATTRS, ...URL_ATTRS]);
// The tokenizer lowercases tag and attribute names, so the token pass compares lowercased lists.
const lowered = (names: Iterable<string>): Set<string> => new Set([...names].map((n) => n.toLowerCase()));
const TOKEN_TAGS = lowered([...HTML_TAGS, ...SVG_TAGS]);
const TOKEN_ATTRS = lowered(SAFE_ATTRS);
// Real talk markup nests a few levels; past this the checker refuses rather than overflow the stack.
const MAX_DEPTH = 256;

const ASSET_URL = /^assets\/[\w\-./]+$/;
const FRAGMENT_URL = /^#[\w\-.:]*$/;
const DATA_IMAGE_URL = /^data:image\/(png|jpeg|gif|webp)[;,]/i;
// image-set() loads bare string URLs that the url(...) scan below never sees.
const STYLE_DANGERS = ['url(javascript:', 'expression(', '@import', 'image-set('];
// A CSS url(...) target, quoted or not; an unclosed url( at the end of the value still loads.
const CSS_URL = /url\(\s*(['"]?)([\s\S]*?)\1\s*(?:\)|$)/gi;
// svg-file mode allows only a leading XML declaration; any other <?...?> is a processing instruction.
const XML_DECL = /^\uFEFF?<\?xml\s[^>]*\?>/;

const refuse = (detail: string): SafeHtmlResult => ({ code: 'unsafe-html', detail });

/** True when `name` is on the attribute allowlist `names` (data-* and aria-* included). */
function isSafeAttrName(name: string, names: Set<string>): boolean {
  return names.has(name) || /^(data|aria)-[\w\-.]*$/.test(name);
}

/** True for a relative assets/ path without `..`, a #fragment, or a raster data: image. */
export function isSafeUrl(url: string): boolean {
  if (FRAGMENT_URL.test(url) || DATA_IMAGE_URL.test(url)) return true;
  return ASSET_URL.test(url) && !url.split('/').includes('..');
}

/** The first dangerous construct in an inline style, or null. CSS escapes and comments are refused
 * outright: a comment marker inside a quoted string can hide a url() from a scan that strips comments. */
export function styleDanger(css: string): string | null {
  if (css.includes('\\')) return 'a CSS escape';
  if (css.includes('/*')) return 'a CSS comment';
  const flat = css.toLowerCase().replace(/[\s'"]/g, '');
  return STYLE_DANGERS.find((d) => flat.includes(d)) ?? null;
}

/** The first url(...) target in a CSS value that is not a safe URL, or null. */
export function unsafeCssUrl(css: string): string | null {
  const targets = [...css.matchAll(CSS_URL)].map((m) => (m[2] ?? '').trim());
  return targets.find((t) => !isSafeUrl(t)) ?? null;
}

function checkAttr(tag: string, name: string, value: string, names: Set<string>): SafeHtmlResult {
  if (!isSafeAttrName(name, names)) return refuse(`attribute ${name} on <${tag}>`);
  if (URL_ATTRS.has(name) && !isSafeUrl(value)) return refuse(`${name}="${value}" on <${tag}>`);
  const isCss = name === 'style' || PAINT_URL_ATTRS.has(name);
  const danger = isCss ? styleDanger(value) : null;
  if (danger) return refuse(`${name} with ${danger} on <${tag}>`);
  const badUrl = isCss ? unsafeCssUrl(value) : null;
  return badUrl === null ? { ok: true } : refuse(`${name} with url(${badUrl}) on <${tag}>`);
}

function checkAttrs(tag: string, attrs: Token.Attribute[], names: Set<string>): SafeHtmlResult {
  for (const a of attrs) {
    const r = checkAttr(tag, a.prefix ? `${a.prefix}:${a.name}` : a.name, a.value, names);
    if (!('ok' in r)) return r;
  }
  return { ok: true };
}

function checkElement(el: P5.Element, depth: number): SafeHtmlResult {
  if (depth > MAX_DEPTH) return refuse('nesting too deep');
  if (!SAFE_TAGS.get(el.namespaceURI)?.has(el.tagName)) return refuse(`<${el.tagName}>`);
  const r = checkAttrs(el.tagName, el.attrs, SAFE_ATTRS);
  return 'ok' in r ? checkChildren(el, depth + 1) : r;
}

function checkChildren(node: P5.ParentNode, depth: number): SafeHtmlResult {
  for (const c of node.childNodes) {
    if (!('tagName' in c)) continue;
    const r = checkElement(c as P5.Element, depth);
    if (!('ok' in r)) return r;
  }
  return { ok: true };
}

/** Check every start tag token, including those the tree builder drops (a stray <body onload> or
 * <html onX>, whose attributes a browser copies onto the live body and html elements). The bare
 * tokenizer never enters RCDATA or CDATA states, so it sees every tag the tree builder sees. */
function checkTokens(html: string): SafeHtmlResult {
  let result: SafeHtmlResult = { ok: true };
  const onStartTag = (t: Token.TagToken): void => {
    if (!('ok' in result)) return;
    result = TOKEN_TAGS.has(t.tagName) ? checkAttrs(t.tagName, t.attrs, TOKEN_ATTRS) : refuse(`<${t.tagName}>`);
  };
  const skip = (): void => undefined;
  const handler = {
    onStartTag, onComment: skip, onDoctype: skip, onEndTag: skip, onEof: skip,
    onCharacter: skip, onNullCharacter: skip, onWhitespaceCharacter: skip,
  };
  new Tokenizer({}, handler).write(html, true);
  return result;
}

/** The first svg-file construct an XML parser acts on but parse5 does not, or null. */
function xmlOnlyDanger(svg: string): string | null {
  if (/<!ENTITY/i.test(svg)) return 'DOCTYPE with ENTITY';
  if (/<!DOCTYPE/i.test(svg)) return 'DOCTYPE';
  return svg.replace(XML_DECL, '').includes('<?') ? 'processing instruction' : null;
}

/** Check that `html` holds only allowlisted tags, attributes, URLs and style values.
 * 'svg-file' mode also refuses any DOCTYPE (an XML parser would expand its entities and apply its
 * ATTLIST defaults, which parse5 never sees) and any processing instruction but the XML declaration
 * (an xml-stylesheet PI loads CSS or XSLT). */
export function checkFragment(html: string, mode: SafeHtmlMode): SafeHtmlResult {
  const xmlDanger = mode === 'svg-file' ? xmlOnlyDanger(html) : null;
  if (xmlDanger) return refuse(xmlDanger);
  const tree = checkChildren(parseFragment(html), 0);
  return 'ok' in tree ? checkTokens(html) : tree;
}
