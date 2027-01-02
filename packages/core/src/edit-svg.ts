// edit-svg.ts: setSvgAttrs, the gate for every SVG attribute write, and deleteSvgParts. Only allowlisted names
// with checked values are written (never on*, href or url(...)); paint follows precedence:
// a hex (or none, currentColor) is an attribute, a var() theme token goes to inline style.
import { addressIndex, attrEdit, byId, elementRemovalRange, indexById, isAddress, patchStyle, removalGuard, resolveAddress, styleEdit, widenToLine } from './edit-html.ts';
import { attrValueRange, sceneElements, type SceneElement } from './html.ts';
import type { SourceFile } from './load.ts';
import { EditError, makeEdit, type Edit, type Patch } from './patch.ts';

export type SvgAttrValue = number | string | null;

const MAX_VALUE = 4096;
const MAX_KEYS = 200;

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
const paint: Check = (v) => HEX.test(v) || TOKEN.test(v) || v === 'none' || v === 'currentColor';

/** The allowlist: groups of writable attributes, the check their values pass, and what it wants. */
const GROUPS: readonly (readonly [Check, string, readonly string[]])[] = [
  [finite(LENGTH), 'a number', ['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2',
    'stroke-width', 'stroke-dashoffset', 'font-size']],
  [finite(UNITLESS), 'a unitless number', ['opacity', 'fill-opacity', 'stroke-opacity', 'data-gap']],
  [isPathData, 'path data', ['d']],
  [(v) => isList(v, true), 'a list of coordinate pairs', ['points']],
  [matches(TRANSFORM), 'a transform list', ['transform']],
  [paint, 'a colour or var() token', ['fill', 'stroke']],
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

/** The element an id or address names; it must be an svg or sit inside one. */
function svgPart(scene: SourceFile, id: string): SceneElement {
  const el = isAddress(id) ? resolveAddress(scene, id).el : byId(scene, id);
  const els = sceneElements(scene.text);
  let i = els.findIndex((e) => e.loc.startOffset === el.loc.startOffset);
  while (i >= 0 && els[i]!.tag.toLowerCase() !== 'svg') {
    i = els[i]!.parent;
    if (i >= 0 && els[i]!.tag.toLowerCase() === 'foreignobject') i = -1; // HTML content, not SVG
  }
  if (i < 0) throw new EditError('not-svg', `${id} is not an SVG element`);
  return el;
}

/**
 * Sets (value) or removes (null) allowlisted attributes of the SVG part `id` (an id or an
 * element address) in one Edit. Paint precedence: a var() token is written to the inline
 * style; any other value is written as the attribute and drops the inline declaration of that
 * property (which would override it), and the style attribute if that empties it; null removes both.
 */
export function setSvgAttrs(scene: SourceFile, id: string, attrs: Readonly<Record<string, SvgAttrValue | undefined>>): Edit {
  const entries = Object.entries(attrs).filter((e): e is [string, SvgAttrValue] => e[1] !== undefined);
  const values = entries.map(([name, v]) => [name, checked(name, v)] as const);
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
  if (keys.length > MAX_KEYS) throw new EditError('too-many-keys', `deleteSvgParts takes at most ${MAX_KEYS} keys, got ${keys.length}`);
  const els = sceneElements(scene.text);
  const picked = new Set(keys.map((key) => {
    const i = keyIndex(scene, els, key);
    removalGuard(scene, els, i, key);
    if (!isDeletablePart(els, i)) throw new EditError('not-svg', `${key} is not an SVG part or an x-wires layer; use deleteElement`);
    return i;
  }));
  const outer = [...picked].filter((i) => !ancestors(els, i).some((p) => picked.has(p)));
  const patches = outer.map((i): Patch => ({ file: scene.path, range: elementRemovalRange(scene.text, els[i]!), newText: '' }));
  // Parts that share a line only fill it together: widen the joined ranges, then join again.
  const widened = joinTouching(patches).map((p): Patch => ({ ...p, range: widenToLine(scene.text, p.range) }));
  return makeEdit({ [scene.path]: scene.text }, joinTouching(widened));
}
