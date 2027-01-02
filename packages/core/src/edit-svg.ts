// edit-svg.ts: setSvgAttrs, the gate for every SVG attribute write, and deleteSvgParts. Only allowlisted names
// with checked values are written (never on*, href or url(...), at most 32 per op); paint follows precedence:
// a hex (or none, currentColor) is an attribute, a var() theme token goes to inline style.
// insertSvgElement adds one allowlisted shape (or g, text, tspan) inside an svg or g, or an
// x-wires layer <svg> under an HTML parent.
import { addressIndex, attrEdit, byId, elementRemovalRange, indexById, insertChildPatch, isAddress, isImplicitlyClosed, patchStyle, removalGuard, resolveAddress, styleEdit, widenToLine } from './edit-html.ts';
import { attrValueRange, sceneElements, type SceneElement } from './html.ts';
import type { SourceFile } from './load.ts';
import { applyPatches, EditError, makeEdit, type Edit, type Patch } from './patch.ts';

export type SvgAttrValue = number | string | null;

export const MAX_VALUE = 4096;
/** The most attributes one setSvgAttrs or insertSvgElement writes. */
export const MAX_ATTRS = 32;
/** The most keys one deleteSvgParts takes; the sidecar wire check and the app schema use this bound. */
export const MAX_DELETE_KEYS = 200;

const NUM = String.raw`[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?`;
const LENGTH = new RegExp(`^${NUM}(?:px|%|em)?$`), UNITLESS = new RegExp(`^${NUM}$`);
const LIST = new RegExp(`^\\s*${NUM}(?:(?:\\s*,\\s*|\\s+)${NUM})*\\s*$`);
const TRANSFORM = new RegExp(`^\\s*(?:(?:matrix|translate|scale|rotate|skewX|skewY)\\s*\\(${LIST.source.slice(1, -1)}\\)\\s*,?\\s*)+$`);
const HEX = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const TOKEN = /^var\(--[\w-]+\)$/;
const ID = /^[A-Za-z_][\w-]*$/;
const WORD = /^[\w.,-]{1,128}$/;
/** Numbers each path command takes per repeat (z takes none). */
const PATH_ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

type Check = (v: string) => boolean;
const oneOf = (...words: string[]): Check => (v) => words.includes(v);
const matches = (re: RegExp): Check => (v) => re.test(v);
const finite = (re: RegExp): Check => (v) => re.test(v) && Number.isFinite(parseFloat(v));

const COMMAND = /\s*([MmLlHhVvCcSsQqTtAaZz])/y, NUMBER = new RegExp(`\\s*,?\\s*${NUM}`, 'y');
const FLAG = /\s*,?\s*[01]/y, END = /\s*$/y;

/** True when `d` is move-first path data whose commands each take whole sets of numbers.
 *  Arc flags are one character each, so the compact `a1 1 0 011 1` that SVGO writes passes. */
function isPathData(d: string): boolean {
  let at = 0, cmd = '', n = 0;
  const take = (re: RegExp): RegExpExecArray | null => { re.lastIndex = at; const m = re.exec(d); if (m) at = re.lastIndex; return m; };
  for (;;) {
    const per = PATH_ARGS[cmd] ?? 0, isFlag = cmd === 'a' && (n % 7 === 3 || n % 7 === 4);
    if (per > 0 && take(isFlag ? FLAG : NUMBER)) { n += 1; continue; }
    if (cmd !== '' && (per === 0 ? n !== 0 : n === 0 || n % per !== 0)) return false;
    const next = take(COMMAND);
    if (!next) return cmd !== '' && take(END) !== null;
    if (cmd === '' && next[1] !== 'M' && next[1] !== 'm') return false;
    cmd = next[1]!.toLowerCase(); n = 0;
  }
}

const isList = (v: string, even = false) => LIST.test(v) && (!even || v.trim().split(/[\s,]+/).length % 2 === 0);
/** A fill or stroke insertSvgElement accepts: hex, a bare var() token, none or currentColor. */
export const isPaint: Check = (v) => HEX.test(v) || TOKEN.test(v) || v === 'none' || v === 'currentColor';

/** The allowlist: groups of writable attributes, the check their values pass, and what it wants. */
const GROUPS: readonly (readonly [Check, string, readonly string[]])[] = [
  [finite(LENGTH), 'a number', ['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2',
    'stroke-width', 'stroke-dashoffset', 'font-size']],
  [finite(UNITLESS), 'a unitless number', ['opacity', 'fill-opacity', 'stroke-opacity', 'data-gap']],
  [isPathData, 'path data', ['d']],
  [(v) => isList(v, true), 'a list of coordinate pairs', ['points']],
  [matches(TRANSFORM), 'a transform list', ['transform']],
  [isPaint, 'a colour or var() token', ['fill', 'stroke']],
  [(v) => v === 'none' || isList(v), 'a dash list', ['stroke-dasharray']],
  [oneOf('butt', 'round', 'square'), 'a line cap', ['stroke-linecap']],
  [oneOf('miter', 'round', 'bevel', 'arcs', 'miter-clip'), 'a line join', ['stroke-linejoin']],
  [matches(/^(?:normal|bold|bolder|lighter|[1-9]00)$/), 'a font weight', ['font-weight']],
  [oneOf('start', 'middle', 'end'), 'a text anchor', ['text-anchor']],
  [matches(ID), 'an id', ['data-from', 'data-to', 'data-head-of']],
  [matches(WORD), 'a plain word', ['data-from-anchor', 'data-to-anchor', 'data-route', 'data-head']],
  [oneOf('app', 'claude'), 'app or claude', ['data-made']],
];
const ALLOWED: ReadonlyMap<string, readonly [Check, string]> = new Map(GROUPS.flatMap(([c, what, names]) => names.map((n) => [n, [c, what] as const])));
const PAINT = new Set(['fill', 'stroke']);
/** Allowlisted names that are not CSS properties; an inline declaration of any other one beats the attribute. */
const NOT_CSS = /^(?:data-|[xy][12]$|points$)/;

/** The value as written, after the name and value checks; throws EditError otherwise. */
function checked(name: string, v: SvgAttrValue): string | null {
  if (/^on/i.test(name)) throw new EditError('bad-attr', `${name}: event handler attributes are refused`);
  const rule = ALLOWED.get(name);
  if (!rule) throw new EditError('bad-attr', `${name} is not allowed on an SVG part`);
  if (v === null) return null;
  if (typeof v === 'number' && !Number.isFinite(v)) throw new EditError('bad-value', `${name}: not a finite number`);
  if (typeof v !== 'number' && typeof v !== 'string') throw new EditError('bad-value', `${name}: expected a number, a string or null`);
  const text = typeof v === 'number' ? String(+v.toFixed(3)) : v;
  if (text.length > MAX_VALUE) throw new EditError('bad-value', `${name}: value is over ${MAX_VALUE} characters`);
  const bad = /url\(|javascript:/i.exec(text.replace(/\s+/g, ''));
  if (bad) throw new EditError('bad-value', `${name}: ${bad[0]} values are refused`);
  if (!rule[0](text)) throw new EditError('bad-value', `${name}: ${JSON.stringify(text)} is not ${rule[1]}`);
  return text;
}

/** The attribute entries of an op, refused past MAX_ATTRS before any name or value is checked. */
function attrEntries(attrs: Readonly<Record<string, SvgAttrValue | undefined>> | undefined): [string, SvgAttrValue][] {
  const entries = Object.entries(attrs ?? {}).filter((e): e is [string, SvgAttrValue] => e[1] !== undefined);
  if (entries.length > MAX_ATTRS) throw new EditError('too-many-attrs', `an SVG op takes at most ${MAX_ATTRS} attributes, got ${entries.length}`);
  return entries;
}

/** Parts no diagram op edits, deletes or inserts into: they run script, load content, animate or restyle the page. */
const HOSTILE_TAGS = new Set(['script', 'foreignobject', 'iframe', 'a', 'use', 'image', 'animate', 'set', 'style',
  'feimage', 'textpath', 'mpath', 'animatemotion', 'animatetransform', 'discard']);
function refuseHostile(el: SceneElement, key: string) {
  if (HOSTILE_TAGS.has(el.tag.toLowerCase())) throw new EditError('bad-tag', `${key} is a <${el.tag}>, which diagram ops leave alone`);
}

/** SVG elements whose children are parsed as HTML. */
const HTML_POINTS = new Set(['foreignobject', 'desc', 'title']);

const element = (scene: SourceFile, id: string): SceneElement => (isAddress(id) ? resolveAddress(scene, id).el : byId(scene, id));

/** True when `el` is an svg or sits inside one (HTML content of a foreignObject, desc or title is not). */
function isSvg(scene: SourceFile, el: SceneElement): boolean {
  const els = sceneElements(scene.text);
  let i = els.findIndex((e) => e.loc.startOffset === el.loc.startOffset);
  while (i >= 0 && els[i]!.tag.toLowerCase() !== 'svg') {
    i = els[i]!.parent;
    if (i >= 0 && HTML_POINTS.has(els[i]!.tag.toLowerCase())) i = -1; // HTML content, not SVG
  }
  return i >= 0;
}

/** The element an id or address names; it must be an svg or sit inside one, with no hostile tag on the way
 *  up to the outermost svg (a nested svg does not end the walk: it may sit inside an <a>). */
function svgPart(scene: SourceFile, id: string): SceneElement {
  const el = element(scene, id);
  refuseHostile(el, id);
  const els = sceneElements(scene.text);
  const i = els.findIndex((e) => e.loc.startOffset === el.loc.startOffset);
  const up = (i < 0 ? [] : [i, ...ancestors(els, i)]).map((a) => els[a]!);
  const html = up.findIndex((e, k) => k > 0 && HTML_POINTS.has(e.tag.toLowerCase())); // HTML content, not SVG
  const svgChain = html < 0 ? up : up.slice(0, html);
  const top = svgChain.findLastIndex((e) => e.tag.toLowerCase() === 'svg');
  if (top < 0) throw new EditError('not-svg', `${id} is not an SVG element`);
  svgChain.slice(1, top + 1).forEach((e) => refuseHostile(e, `an ancestor of ${id}`));
  return el;
}

/**
 * Sets (value) or removes (null) allowlisted attributes of the SVG part `id` (an id or an
 * element address) in one Edit. Paint precedence: a var() token is written to the inline
 * style; any other value is written as the attribute and drops the inline declaration of that
 * property (which would override it), and the style attribute if that empties it; null removes both.
 */
export function setSvgAttrs(scene: SourceFile, id: string, attrs: Readonly<Record<string, SvgAttrValue | undefined>>): Edit {
  const values = attrEntries(attrs).map(([name, v]) => [name, checked(name, v)] as const);
  const el = svgPart(scene, id);
  const toStyle = (name: string, v: string | null) => PAINT.has(name) && v !== null && TOKEN.test(v);
  const style = Object.fromEntries(values.filter(([n]) => !NOT_CSS.test(n)).map(([n, v]) => [n, toStyle(n, v) ? v : null]));
  const attrPatches = values.flatMap(([n, v]) => (toStyle(n, v) ? [] : attrEdit(scene, el, n, v).patches));
  return makeEdit({ [scene.path]: scene.text }, joinTouching([...attrPatches, ...stylePatches(scene, el, style)]));
}

/** styleEdit, but an emptied style attribute is removed, and an entity in the style text is refused
 *  (the browser decodes it, so a declaration could hide from the match). */
function stylePatches(scene: SourceFile, el: SceneElement, style: Record<string, string | null>): readonly Patch[] {
  const loc = el.loc.attrs?.style, vr = loc ? attrValueRange(scene.text, loc) : null;
  if (!vr || !Object.keys(style).length) return styleEdit(scene, el, style).patches;
  const raw = scene.text.slice(vr.start, vr.end);
  if (/&(?!(?:quot|amp|apos|#34|#39);)/.test(raw)) throw new EditError('bad-style', `${el.id ?? el.tag}: its style has a character reference; fix the source first`);
  return (patchStyle(raw, style).trim() ? styleEdit(scene, el, style) : attrEdit(scene, el, 'style', null)).patches;
}

/** Merges touching patches (say an insertion and a removal at the tag end) so no two inverses share an offset. */
function joinTouching(patches: readonly Patch[]): Patch[] {
  return [...patches].sort((a, b) => a.range[0] - b.range[0] || a.range[1] - b.range[1]).reduce<Patch[]>((out, p) => {
    const last = out[out.length - 1];
    if (!last || last.range[1] < p.range[0]) return [...out, p];
    if (last.range[1] > p.range[0]) throw new EditError('overlap', 'two patches of one edit overlap');
    return [...out.slice(0, -1), { file: p.file, range: [last.range[0], p.range[1]], newText: last.newText + p.newText }];
  }, []);
}

/** Index in `els` (parsed once from `scene`) of the element a key (an id or an element address) names. */
const keyIndex = (scene: SourceFile, els: readonly SceneElement[], key: string): number =>
  isAddress(key) ? addressIndex(scene, els, key).at : indexById(scene, els, key);

/** HTML integration points inside an svg: their content parses as HTML. */
const SVG_HTML_POINTS = new Set(['foreignobject', 'title', 'desc']);

const ancestors = (els: readonly SceneElement[], i: number): number[] =>
  els[i]!.parent < 0 ? [] : [els[i]!.parent, ...ancestors(els, els[i]!.parent)];

/** True when element `i` sits inside an svg (not through foreignObject, title or desc), or is an x-wires layer. */
function isDeletablePart(els: readonly SceneElement[], i: number): boolean {
  const tags = ancestors(els, i).map((p) => els[p]!.tag.toLowerCase());
  const svgAt = tags.indexOf('svg'), htmlAt = tags.findIndex((t) => SVG_HTML_POINTS.has(t));
  if (svgAt >= 0 && (htmlAt < 0 || htmlAt > svgAt)) return true;
  const el = els[i]!;
  return el.tag.toLowerCase() === 'svg' && (el.attrs.get('class') ?? '').split(/\s+/).includes('x-wires');
}

/**
 * Removes several SVG parts (ids or element addresses, all resolved against the same source)
 * in one Edit. A key inside another key, or a repeat, is dropped; each range (or run of touching
 * ranges) takes its line when nothing else is on it. Refuses an empty list, over 200 keys, what removalGuard refuses
 * (a scene root, a part containing one, a misnested part), and a key
 * that is neither inside an svg nor an x-wires layer (deleteElement covers HTML).
 */
export function deleteSvgParts(scene: SourceFile, keys: readonly string[]): Edit {
  if (!keys.length) throw new EditError('no-keys', 'deleteSvgParts needs at least one key');
  if (keys.length > MAX_DELETE_KEYS) throw new EditError('too-many-keys', `deleteSvgParts takes at most ${MAX_DELETE_KEYS} keys, got ${keys.length}`);
  const els = sceneElements(scene.text);
  const picked = new Set(keys.map((key) => {
    const i = keyIndex(scene, els, key);
    removalGuard(scene, els, i, key);
    refuseHostile(els[i]!, key);
    if (!isDeletablePart(els, i)) throw new EditError('not-svg', `${key} is not an SVG part or an x-wires layer; use deleteElement`);
    return i;
  }));
  const outer = [...picked].filter((i) => !ancestors(els, i).some((p) => picked.has(p)));
  const patches = outer.map((i): Patch => ({ file: scene.path, range: elementRemovalRange(scene.text, els[i]!), newText: '' }));
  // Parts that share a line only fill it together: widen the joined ranges, then join again.
  const widened = joinTouching(patches).map((p): Patch => ({ ...p, range: widenToLine(scene.text, p.range) }));
  return makeEdit({ [scene.path]: scene.text }, joinTouching(widened));
}

/** Tags insertSvgElement writes inside an svg (plus the x-wires svg under HTML); each other tag
 *  (HOSTILE_TAGS, filters) is refused. */
const SHAPES = new Set(['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path']);
const CONTAINERS = new Set(['g', 'text', 'tspan']);
const CLASS = /^[\w-]{1,64}(?:\s+[\w-]{1,64}){0,15}$/;

export interface InsertSvgArgs {
  /** The id or element address of the svg or g the new part goes in (a tspan goes in a text). */
  parent: string;
  tag: string;
  /** C2.1's allowlisted attributes plus id and class; a var() paint becomes inline style. */
  attrs?: Readonly<Record<string, SvgAttrValue | undefined>>;
  /** Text content, for text and tspan only. */
  text?: string;
  /** Position among the parent's element children (default: last). */
  index?: number;
}

/** The markup of the new part: shapes self-close, g, text and tspan carry an explicit end tag. */
function svgMarkup(scene: SourceFile, tag: string, attrs: InsertSvgArgs['attrs'], text?: string): string {
  if (!SHAPES.has(tag) && !CONTAINERS.has(tag)) throw new EditError('bad-tag', `<${tag}> cannot be inserted into an SVG`);
  if (text !== undefined && tag !== 'text' && tag !== 'tspan') throw new EditError('bad-element', `<${tag}> takes no text`);
  const out = attrEntries(attrs).map(([n, v]) => [n, n === 'id' || n === 'class' ? ownAttr(scene, n, v) : written(n, v)] as const);
  const style = out.filter(([n, v]) => PAINT.has(n) && TOKEN.test(v)).map(([n, v]) => `${n}:${v}`).join(';');
  const list = out.filter(([n, v]) => !(PAINT.has(n) && TOKEN.test(v))).map(([n, v]) => ` ${n}="${v}"`).join('') + (style ? ` style="${style}"` : '');
  if (SHAPES.has(tag)) return `<${tag}${list}/>`;
  if (text !== undefined && (typeof text !== 'string' || text.length > MAX_VALUE)) throw new EditError('bad-value', `text: expected a string of at most ${MAX_VALUE} characters`);
  const eol = scene.text.includes('\r\n') ? '\r\n' : '\n';
  const body = (text ?? '').replace(/\r\n|\r|\n/g, eol).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<${tag}${list}>${body}</${tag}>`;
}

/** checked(), but null is refused: an insert has no attribute to remove. */
function written(name: string, v: SvgAttrValue): string {
  const text = checked(name, v);
  if (text === null) throw new EditError('bad-value', `${name}: a new part takes a value, not null`);
  return text;
}

/** Checks an id (well formed and unused in the file, html and body included) or a class list. */
function ownAttr(scene: SourceFile, name: 'id' | 'class', v: SvgAttrValue): string {
  const text = typeof v === 'string' ? v : '';
  if (!(name === 'id' ? ID : CLASS).test(text)) throw new EditError('bad-value', `${name}: ${JSON.stringify(v)} is not ${name === 'id' ? 'an id' : 'a class list'}`);
  const inTags = new RegExp(`\\sid\\s*=\\s*(["']?)${text}\\1(?=[\\s/>]|$)`, 'i'); // ID allows no regex metacharacters
  if (name === 'id' && (inTags.test(scene.text) || sceneElements(scene.text).some((e) => e.id === text))) throw new EditError('duplicate-id', `#${text} already exists in ${scene.path}`);
  return text;
}

const CSS_LENGTH = new RegExp(`^(?:${NUM}(?:px|%|em|rem|vw|vh)?|auto)$`);
/** The declarations a wire layer's style may carry, and the check each value passes. */
const LAYER_STYLE: Readonly<Record<string, Check>> = {
  position: oneOf('absolute', 'relative', 'fixed', 'static'),
  inset: (v) => { const parts = v.split(/\s+/); return parts.length <= 4 && parts.every((p) => CSS_LENGTH.test(p)); },
  width: matches(CSS_LENGTH), height: matches(CSS_LENGTH),
  'pointer-events': oneOf('none', 'auto', 'all', 'visiblePainted', 'painted', 'stroke'),
  'z-index': matches(/^(?:-?\d{1,6}|auto)$/),
};

/** The style of a wire layer, rewritten as prop:value;...; each declaration must be on the list. */
function layerStyle(v: SvgAttrValue): string {
  if (typeof v !== 'string' || v.length > MAX_VALUE) throw new EditError('bad-style', 'style: expected a string of declarations');
  const decls = v.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
    const m = /^([\w-]+)\s*:\s*(.+)$/.exec(d), check = m && Object.hasOwn(LAYER_STYLE, m[1]!) ? LAYER_STYLE[m[1]!] : undefined;
    if (!m || !check || !check(m[2]!.trim())) throw new EditError('bad-style', `style: ${JSON.stringify(d)} is not allowed on a wire layer`);
    return `${m[1]}:${m[2]!.trim()}`;
  });
  return decls.join(';');
}

/** The markup of an x-wires layer: an id and a class list with x-wires, an optional restricted style, an end tag. */
function layerMarkup(scene: SourceFile, attrs: InsertSvgArgs['attrs'], text?: string): string {
  if (text !== undefined) throw new EditError('bad-element', '<svg> takes no text');
  const a = Object.fromEntries(Object.entries(attrs ?? {}).filter(([, v]) => v !== undefined));
  const other = Object.keys(a).find((n) => n !== 'id' && n !== 'class' && n !== 'style');
  if (other !== undefined) throw new EditError('bad-attr', `${other} is not allowed on a wire layer`);
  if (a.id === undefined) throw new EditError('bad-value', 'a wire layer needs an id');
  const id = ownAttr(scene, 'id', a.id!), cls = a.class === undefined ? '' : ownAttr(scene, 'class', a.class);
  if (!cls.split(/\s+/).includes('x-wires')) throw new EditError('bad-value', 'a wire layer needs the class x-wires');
  const style = a.style === undefined ? '' : layerStyle(a.style);
  return `<svg id="${id}" class="${cls}"${style ? ` style="${style}"` : ''}></svg>`;
}

/** HTML elements whose content is raw text, inert or fallback only, where a layer would corrupt or never render. */
const NON_ELEMENT_PARENTS: ReadonlySet<string> = new Set([
  'script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext', 'template',
  'canvas', 'video', 'audio', 'object', 'picture',
]);

/** True when `el` is a <math> or sits inside one, where an <svg> tag may parse as MathML. */
function inMath(els: readonly SceneElement[], el: SceneElement): boolean {
  for (let i = els.findIndex((e) => e.loc.startOffset === el.loc.startOffset); i >= 0; i = els[i]!.parent) {
    if (els[i]!.tag.toLowerCase() === 'math') return true;
  }
  return false;
}

/** Refuses a layer the parser would not keep as a child of `parent` (a table foster-parents it, a select drops it). */
function checkLanded(scene: SourceFile, parent: SceneElement, patch: Patch, id: string): void {
  const els = sceneElements(applyPatches(scene.text, [patch], scene.path));
  const layer = els.find((e) => e.id === id && e.tag === 'svg');
  const host = layer && layer.parent >= 0 ? els[layer.parent] : undefined;
  if (!host || host.loc.startOffset !== parent.loc.startOffset) throw new EditError('bad-parent', `a wire layer <svg> would not stay inside <${parent.tag}>`);
}

/** Inserts an x-wires layer <svg> into the HTML element `args.parent`; a nested svg is refused. */
function insertLayer(scene: SourceFile, args: InsertSvgArgs): Edit {
  const html = layerMarkup(scene, args.attrs, args.text);
  const parent = element(scene, args.parent);
  if (isSvg(scene, parent)) throw new EditError('bad-parent', `a wire layer <svg> goes under an HTML parent, not <${parent.tag}>`);
  if (NON_ELEMENT_PARENTS.has(parent.tag.toLowerCase()) || inMath(sceneElements(scene.text), parent)) {
    throw new EditError('bad-parent', `a wire layer <svg> cannot go inside <${parent.tag}>`);
  }
  const patch = insertChildPatch(scene, parent, html, args.index);
  checkLanded(scene, parent, patch, String(args.attrs!.id));
  return makeEdit({ [scene.path]: scene.text }, [patch]);
}

/** Inserts one SVG part into the svg or g `args.parent` (an id or an element address) in one Edit,
 *  or (tag svg) an x-wires layer into an HTML parent. */
export function insertSvgElement(scene: SourceFile, args: InsertSvgArgs): Edit {
  const tag = args.tag;
  if (tag === 'svg') return insertLayer(scene, args);
  const html = svgMarkup(scene, tag, args.attrs, args.text);
  const parent = svgPart(scene, args.parent), ptag = parent.tag.toLowerCase();
  const fits = tag === 'tspan' ? ptag === 'text' : ptag === 'svg' || ptag === 'g';
  if (!fits) throw new EditError('bad-parent', `<${tag}> cannot go inside <${parent.tag}>`);
  const patch = ptag === 'text' ? textChildPatch(scene, parent, html, args.index) : insertChildPatch(scene, parent, html, args.index);
  return makeEdit({ [scene.path]: scene.text }, [patch]);
}

/** Places a tspan in a text as is: whitespace there renders, so none is added, and the
 *  insertion lands before the element child at `index` (or before the end tag when last). */
function textChildPatch(scene: SourceFile, parent: SceneElement, html: string, index?: number): Patch {
  const et = parent.loc.endTag;
  if (!et) throw new EditError('no-end-tag', `the parent <${parent.tag}> has no explicit end tag`);
  const els = sceneElements(scene.text);
  const me = els.findIndex((e) => e.loc.startOffset === parent.loc.startOffset && e.tag === parent.tag);
  const kids = els.filter((e) => e.parent === me);
  const at = index ?? kids.length;
  if (!Number.isInteger(at) || at < 0 || at > kids.length) throw new EditError('bad-index', `index ${at} is outside 0..${kids.length}`);
  const prev = kids[at - 1];
  if (prev && isImplicitlyClosed(scene.text, prev)) throw new EditError('no-end-tag', `the <${prev.tag}> before index ${at} has no explicit end tag`);
  const offset = at < kids.length ? kids[at]!.loc.startOffset : et.startOffset;
  return { file: scene.path, range: [offset, offset], newText: html };
}
