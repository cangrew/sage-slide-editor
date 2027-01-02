// edit-html.ts: scene edits on source text: setText, setStyle, setAttr, setArrow, deleteElement, reorderElement, insertElement, pasteElement. Elements are found by
// id with parse5 source locations; only the bytes of the target range are rewritten.
import { attrValueRange, isLocalRef, sceneElements, type SceneElement } from './html.ts';
import type { SourceFile } from './load.ts';
import { applyPatches, EditError, makeEdit, type Edit, type Patch } from './patch.ts';
import { arrowParts, readArrow, template, type ArrowHead, type ArrowParts, type ArrowPoint, type ArrowSpec, type MadeBy, type PrimitiveBox, type PrimitiveKind } from './primitives.ts';
import { checkFragment, styleDanger, unsafeCssUrl } from './safe-html.ts';

/** Index of the one element of `els` with this id; throws 'no-element' or 'duplicate-element'. */
export function indexById(scene: SourceFile, els: readonly SceneElement[], id: string): number {
  const found = els.flatMap((e, i) => (e.id === id ? [i] : []));
  if (!found.length) throw new EditError('no-element', `no element #${id} in ${scene.path}`);
  if (found.length > 1) throw new EditError('duplicate-element', `#${id} occurs ${found.length} times in ${scene.path}`);
  return found[0]!;
}

export function byId(scene: SourceFile, id: string): SceneElement {
  const els = sceneElements(scene.text);
  return els[indexById(scene, els, id)]!;
}

const edit = (scene: SourceFile, range: [number, number], newText: string): Edit =>
  makeEdit({ [scene.path]: scene.text }, [{ file: scene.path, range, newText }]);

/** Replace the inner HTML of #id. The element needs an explicit end tag. */
export function setText(scene: SourceFile, id: string, html: string): Edit {
  const el = byId(scene, id);
  const st = el.loc.startTag, et = el.loc.endTag;
  if (!st || !et) throw new EditError('no-end-tag', `#${id} has no explicit end tag`);
  return edit(scene, [st.endOffset, et.startOffset], html);
}

/** True for a chapter's scene root (`<div class="scene" ...>`), which deleteElement refuses. */
export const isSceneRoot = (el: SceneElement) => (el.attrs.get('class') ?? '').split(/\s+/).includes('scene');

/**
 * The source range that removes `el` (void and self-closing tags included): its own range,
 * widened to its whole line (and that line's break) when nothing else is on the line.
 */
export const elementRemovalRange = (text: string, el: SceneElement): [number, number] =>
  widenToLine(text, [el.loc.startOffset, el.loc.endOffset]);

/** `[start, end]` widened to its whole line (and that line's break) when only spaces or tabs are beside it. */
export function widenToLine(text: string, [start, end]: readonly [number, number]): [number, number] {
  let ls = start, le = end;
  while (ls > 0 && (text[ls - 1] === ' ' || text[ls - 1] === '\t')) ls--;
  while (le < text.length && (text[le] === ' ' || text[le] === '\t')) le++;
  const ownLine = (ls === 0 || text[ls - 1] === '\n') && (le === text.length || text[le] === '\n' || text[le] === '\r');
  if (!ownLine) return [start, end];
  if (text.startsWith('\r\n', le)) return [ls, le + 2];
  if (text[le] === '\n' || text[le] === '\r') return [ls, le + 1];
  return [ls, le];
}

/** True when element `i` of `els` sits inside element `anc` (parent chain). */
function isDescendant(els: readonly SceneElement[], i: number, anc: number): boolean {
  for (let p = els[i]!.parent; p >= 0; p = els[p]!.parent) if (p === anc) return true;
  return false;
}

/**
 * True when element `i`'s source range fits the tree around `target`: disjoint from it,
 * enclosing it, or a descendant inside it. Misnested markup (`<b><i>q</b>z</i>`) breaks this:
 * the parser reopens `<i>` after `</b>`, so the target's source range no longer matches its subtree.
 */
function nestsCleanly(els: readonly SceneElement[], i: number, target: number): boolean {
  const o = els[i]!.loc, t = els[target]!.loc;
  if (o.endOffset <= t.startOffset || o.startOffset >= t.endOffset) return true;
  if (o.startOffset <= t.startOffset && o.endOffset >= t.endOffset) return !isDescendant(els, i, target);
  return o.startOffset >= t.startOffset && o.endOffset <= t.endOffset && isDescendant(els, i, target);
}

/**
 * Throws unless element `at` of `els` may be removed: refuses a scene root or an element that
 * contains one ('scene-root'), and one whose source range is misnested with its neighbours ('misnested').
 */
export function removalGuard(scene: SourceFile, els: readonly SceneElement[], at: number, label: string): void {
  const rootAt = els.findIndex((e, i) => isSceneRoot(e) && (i === at || isDescendant(els, i, at)));
  if (rootAt === at) throw new EditError('scene-root', `${label} is the scene root of ${scene.path}; it cannot be deleted`);
  if (rootAt >= 0) throw new EditError('scene-root', `${label} contains a scene root of ${scene.path}; it cannot be deleted`);
  if (!els.every((_, i) => i === at || nestsCleanly(els, i, at))) {
    throw new EditError('misnested', `${label} is misnested with its neighbours in ${scene.path}; fix the source first`);
  }
}

/** Remove #id and everything inside it, guarded by removalGuard. */
export function deleteElement(scene: SourceFile, id: string): Edit {
  const els = sceneElements(scene.text);
  const at = indexById(scene, els, id);
  removalGuard(scene, els, at, `#${id}`);
  return edit(scene, elementRemovalRange(scene.text, els[at]!), '');
}

const escAttr = (v: string, quote: string) =>
  v.replace(/&/g, '&amp;').replace(quote === "'" ? /'/g : /"/g, quote === "'" ? '&#39;' : '&quot;');

/** True when the start tag spells attribute `name` more than once (parse5 keeps the first). */
function hasDuplicateAttr(text: string, el: SceneElement, name: string): boolean {
  const st = el.loc.startTag!;
  // blank out quoted values so a value that contains the name does not count
  const tag = text.slice(st.startOffset, st.endOffset).replace(/"[^"]*"|'[^']*'/g, (m) => " ".repeat(m.length));
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (tag.match(new RegExp(`\\s${esc}(?=[\\s=/>])`, "gi"))?.length ?? 0) > 1;
}

/** The whitespace that starts the line before `offset`, or null when other text precedes it there. */
function lineIndent(text: string, offset: number): string | null {
  const lead = text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset);
  return /^[ \t]*$/.test(lead) ? lead : null;
}

/** One indentation unit, a tab when the parent is tab-indented, else two spaces. */
const indentUnit = (indent: string) => (indent.includes('\t') ? '\t' : '  ');

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** True when the element is still open where its source range ends (an implied end tag, as in `<p>a</div>`). */
export function isImplicitlyClosed(text: string, el: SceneElement): boolean {
  if (el.loc.endTag || VOID_TAGS.has(el.tag)) return false;
  const st = el.loc.startTag;
  return !st || !text.slice(st.startOffset, st.endOffset).endsWith('/>');
}

/**
 * A patch that inserts `html` as the index-th element child of `parent` (default: last). It
 * goes on its own line at the previous sibling's indentation (the next sibling's when it is
 * first), inline when that sibling shares its line, and an empty parent gets the parent's
 * indentation plus one unit.
 */
export function insertChildPatch(scene: SourceFile, parent: SceneElement, html: string, index?: number): Patch {
  const text = scene.text, st = parent.loc.startTag, et = parent.loc.endTag;
  if (!st || !et) throw new EditError('no-end-tag', `the parent <${parent.tag}> has no explicit end tag`);
  const els = sceneElements(text);
  const me = els.findIndex((e) => e.loc.startOffset === parent.loc.startOffset && e.loc.endOffset === parent.loc.endOffset && e.tag === parent.tag);
  if (me === -1) throw new EditError('stale-path', `the parent <${parent.tag}> is not in ${scene.path}`);
  const kids = els.filter((e) => e.parent === me);
  const at = index ?? kids.length;
  if (!Number.isInteger(at) || at < 0 || at > kids.length) throw new EditError('bad-index', `index ${at} is outside 0..${kids.length}`);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const patch = (offset: number, newText: string): Patch => ({ file: scene.path, range: [offset, offset], newText });
  const prev = kids[at - 1];
  if (prev) {
    if (isImplicitlyClosed(text, prev)) throw new EditError('no-end-tag', `the <${prev.tag}> before index ${at} has no explicit end tag`);
    const ind = lineIndent(text, prev.loc.startOffset);
    return patch(prev.loc.endOffset, ind === null ? html : eol + ind + html);
  }
  const next = kids[0];
  if (next) {
    const ind = lineIndent(text, next.loc.startOffset);
    return patch(next.loc.startOffset, ind === null ? html : html + eol + ind);
  }
  const own = lineIndent(text, st.startOffset) ?? '';
  const closeOnOwnLine = text.slice(st.endOffset, et.startOffset).includes('\n');
  return patch(st.endOffset, eol + own + indentUnit(own) + html + (closeOnOwnLine ? '' : eol + own));
}

/** An arrow insert's endpoints (stage px), head (default end) and shaft width (default 2). */
export interface InsertArrow {
  from: ArrowPoint;
  to: ArrowPoint;
  head?: ArrowHead;
  width?: number;
}

export interface InsertElementArgs {
  kind: PrimitiveKind | 'arrow';
  /** The id of the .scene element the new element goes in. */
  root: string;
  id: string;
  /** Every kind but arrow; an arrow takes `arrow` instead. */
  box?: PrimitiveBox;
  arrow?: InsertArrow;
  text?: string;
  src?: string;
  alt?: string;
  made?: MadeBy;
  /** Position among the root's element children (default: last). */
  index?: number;
}

/**
 * True when a browser resolves src to a file under the talk root. URL parsing drops leading controls and
 * spaces and any tab or newline (so ' java\tscript:' is still a script URL), and reads a backslash as a
 * slash (so two leading backslashes make a network path). After that the ref must be local, not start at '/', and have
 * no '..' segment, written plainly or percent-encoded.
 */
function isTalkFileRef(src: string): boolean {
  const ref = src.replace(/^[\x00-\x20]+/, '').replace(/[\t\n\r]/g, '').replace(/\\/g, '/');
  if (!isLocalRef(ref) || ref.startsWith('/')) return false;
  return !ref.split(/[?#]/)[0]!.split('/').some((seg) => /^(?:\.|%2e){2}$/i.test(seg));
}

/** The template() markup for an insert: an arrow takes `arrow` and no box, every other kind a box and no arrow. */
function primitiveHtml({ kind, root: _root, index: _index, box, arrow, ...opts }: InsertElementArgs): string {
  if (kind === 'arrow') {
    if (!arrow || box) throw new Error('an arrow takes arrow {from, to} and no box');
    return template('arrow', { id: opts.id, ...(opts.made ? { made: opts.made } : {}), ...arrow });
  }
  if (!box || arrow) throw new Error(`a ${kind} takes a box and no arrow`);
  return template(kind, { ...opts, box });
}

/** Insert a primitive (template()) into the .scene element #root of this file. */
export function insertElement(scene: SourceFile, args: InsertElementArgs): Edit {
  const { kind, root, index } = args;
  const parent = sceneRoot(scene, root, []);
  if (!args.id || /\s/.test(args.id) || isAddress(args.id)) throw new EditError('bad-id', `bad element id "${args.id}"`);
  if (sceneElements(scene.text).some((e) => e.id === args.id)) throw new EditError('duplicate-id', `#${args.id} already exists in ${scene.path}`);
  if (kind === 'image' && args.src && !isTalkFileRef(args.src)) {
    throw new EditError('unsafe-attr', `an image src must be a file in the talk, not "${args.src}"`);
  }
  let html: string;
  try {
    html = primitiveHtml(args);
  } catch (e) {
    throw new EditError('bad-element', (e as Error).message);
  }
  return makeEdit({ [scene.path]: scene.text }, [insertChildPatch(scene, parent, html, index)]);
}

/** The single .scene element #root of this file; throws when any of `newIds` is already taken. */
function sceneRoot(scene: SourceFile, root: string, newIds: readonly string[]): SceneElement {
  const els = sceneElements(scene.text);
  const roots = els.filter((e) => e.id === root && (e.attrs.get('class') ?? '').split(/\s+/).includes('scene'));
  if (roots.length !== 1) throw new EditError('no-root', `no single .scene element #${root} in ${scene.path}`);
  const taken = newIds.find((id) => els.some((e) => e.id === id));
  if (taken !== undefined) throw new EditError('duplicate-id', `#${taken} already exists in ${scene.path}`);
  return roots[0]!;
}

/** Where a new attribute goes: just before `>` or `/>` of the start tag. */
function insertPoint(text: string, el: SceneElement): number {
  const st = el.loc.startTag!;
  let i = st.endOffset - 1;
  if (text[i - 1] === '/') i--;
  while (i > st.startOffset && /\s/.test(text[i - 1]!)) i--;
  return i;
}

/** Attributes whose value is a URL a browser may load or navigate to. */
const URL_ATTRS = new Set(['src', 'href', 'xlink:href', 'poster', 'action', 'formaction', 'data']);
/** Attributes whose value is CSS that may load a url(...), checked as pasteElement checks them. */
const CSS_ATTRS = new Set(['style', 'fill', 'stroke', 'mask', 'clip-path']);
/** SVG animation attributes that can write a URL into another attribute (`<set attributeName="href">`). */
const ANIM_ATTRS = new Set(['to', 'from']);
/** URL schemes that run script. */
const SCRIPT_SCHEME = /^(?:javascript|vbscript):/i;
/** data: MIME types a frame renders as a document that may run script. */
const SCRIPT_MIMES = new Set(['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'application/xml']);

/**
 * True when `value` is a script URL as a browser reads it: leading whitespace and control
 * characters dropped, tabs and line breaks removed anywhere, any case, and for data: URLs the
 * MIME type trimmed of whitespace.
 */
function isScriptUrl(value: string): boolean {
  // eslint-disable-next-line no-control-regex
  const url = value.replace(/[\t\n\r]/g, '').replace(/^[\x00-\x20]+/, '');
  if (SCRIPT_SCHEME.test(url)) return true;
  if (!/^data:/i.test(url)) return false;
  const mime = url.slice(5).split(',')[0]!.split(';')[0]!.trim().toLowerCase();
  return SCRIPT_MIMES.has(mime);
}

/** The URLs a value of attribute `lower` can carry (`values` is a `;` separated list). */
function urlsIn(lower: string, value: string): string[] {
  if (URL_ATTRS.has(lower) || ANIM_ATTRS.has(lower)) return [value];
  return lower === 'values' ? value.split(';') : [];
}

/**
 * Refuse attributes that run script: event handlers (on*), srcdoc, and script URLs in URL
 * attributes and SVG animation values, and style or paint CSS that pasteElement would refuse.
 * Removing an attribute (`null`) is always allowed.
 */
function checkSafeAttr(name: string, value: string | true | null) {
  if (value === null) return;
  const lower = name.toLowerCase();
  if (lower.startsWith('on') || lower === 'srcdoc') throw new EditError('unsafe-attr', `setAttr does not write ${name} (it runs script)`);
  if (typeof value !== 'string') return;
  if (urlsIn(lower, value).some(isScriptUrl)) throw new EditError('unsafe-attr', `setAttr does not write a script URL into ${name}`);
  const css = CSS_ATTRS.has(lower) ? styleDanger(value) ?? unsafeCssUrl(value) : null;
  if (css !== null) throw new EditError('unsafe-attr', `setAttr does not write ${name} with ${css} (it loads or runs outside the talk)`);
}

/**
 * Set, add (value string, or `true` for a bare attribute) or remove (`null`) an attribute.
 * An existing value is replaced inside its quotes; quoting style is kept (an unquoted value
 * that holds `&` is quoted, so a character reference cannot hide a script URL). Throws EditError
 * 'unsafe-attr' for event handlers, srcdoc and script URLs (checkSafeAttr).
 */
export function setAttr(scene: SourceFile, id: string, name: string, value: string | true | null): Edit {
  checkSafeAttr(name, value);
  return attrEdit(scene, byId(scene, id), name, value);
}

/** setAttr on an element already found (by id, or by address for setSvgAttrs). */
export function attrEdit(scene: SourceFile, el: SceneElement, name: string, value: string | true | null): Edit {
  if (!/^[^\s"'>/=]+$/.test(name)) throw new EditError('bad-attr', `bad attribute name "${name}"`);
  checkSafeAttr(name, value);
  const text = scene.text;
  if (hasDuplicateAttr(text, el, name)) throw new EditError('duplicate-attr', `#${el.id ?? el.tag} repeats the ${name} attribute (an HTML parse error); fix the source first`);
  const loc = el.loc.attrs?.[name.toLowerCase()];
  if (loc) {
    if (value === null) {
      let s = loc.startOffset;
      while (s > 0 && /\s/.test(text[s - 1]!)) s--;
      return edit(scene, [s, loc.endOffset], '');
    }
    const vr = attrValueRange(text, loc);
    if (value === true) return edit(scene, [loc.startOffset, loc.endOffset], name);
    if (!vr) return edit(scene, [loc.startOffset, loc.endOffset], `${name}="${escAttr(value, '"')}"`);
    if (!vr.quote) return edit(scene, [vr.start, vr.end], /^[^\s"'=<>`&]+$/.test(value) ? value : `"${escAttr(value, '"')}"`);
    return edit(scene, [vr.start, vr.end], escAttr(value, vr.quote));
  }
  if (value === null) return makeEdit({ [scene.path]: text }, []);
  const at = insertPoint(text, el);
  return edit(scene, [at, at], value === true ? ` ${name}` : ` ${name}="${escAttr(value, '"')}"`);
}

export interface StyleProps {
  left?: number | string | null | undefined;
  top?: number | string | null | undefined;
  width?: number | string | null | undefined;
  height?: number | string | null | undefined;
  fontSize?: number | string | null | undefined;
  // Text formatting (the canvas's format bar and the inspector). Strings are CSS values;
  // fontWeight also takes a number (written without a unit, e.g. 700).
  color?: string | null | undefined;
  textAlign?: string | null | undefined;
  fontWeight?: number | string | null | undefined;
  fontStyle?: string | null | undefined;
  fontFamily?: string | null | undefined;
  textDecoration?: string | null | undefined;
  // 'relative' when the canvas moves an object that sat in the page flow.
  position?: string | null | undefined;
  // Fill and border (the inspector). borderStyle: solid, dashed, dotted or none.
  background?: string | null | undefined;
  borderColor?: string | null | undefined;
  borderWidth?: number | string | null | undefined;
  borderStyle?: string | null | undefined;
  borderRadius?: number | string | null | undefined;
  // Written without a unit: opacity 0 to 1, zIndex an integer of 0 or more.
  opacity?: number | string | null | undefined;
  zIndex?: number | string | null | undefined;
  // The CSS rotate property: a number is degrees (written as 15deg), a string a plain deg value,
  // -360 to 360. It composes with the transform the engine animates, so entrances end rotated.
  rotate?: number | string | null | undefined;
}

/** The properties setStyle writes. */
export const STYLE_KEYS = ['left', 'top', 'width', 'height', 'fontSize', 'color', 'textAlign', 'fontWeight', 'fontStyle', 'fontFamily', 'textDecoration', 'position',
  'background', 'borderColor', 'borderWidth', 'borderStyle', 'borderRadius', 'opacity', 'zIndex', 'rotate'] as const;
/** The positions setStyle writes (the canvas makes an object in the page flow relative). */
const POSITIONS = new Set(['relative', 'absolute', 'static']);
/** Properties whose numbers are written without a unit. */
const UNITLESS = new Set(['fontWeight', 'opacity', 'zIndex']);
/** Properties whose numbers take a unit other than px. */
const UNIT: Readonly<Record<string, string>> = { rotate: 'deg' };
/** Properties that take strings only (the text keys, fills and the enumerated keys). */
const STRING_KEYS = new Set(['color', 'textAlign', 'fontStyle', 'fontFamily', 'textDecoration', 'position', 'background', 'borderColor', 'borderStyle']);
/** The border styles setStyle writes. */
const BORDER_STYLES = new Set(['solid', 'dashed', 'dotted', 'none']);
/** The largest z-index setStyle writes (a CSS integer that never prints in exponent form). */
const Z_INDEX_MAX = 2147483647;
/** A var(--token) reference, the only non-numeric string opacity and zIndex take. */
const VAR_TOKEN = /^var\(--[\w-]+\)$/;
/** The largest rotation, either way, setStyle writes (degrees). */
const ROTATE_MAX = 360;
/**
 * Range checks for the numeric keys: the string form, the value (a string's leading number),
 * what the error names, and whether a var(--token) passes.
 */
const NUMBER_RANGES: Record<string, [text: RegExp, ok: (n: number) => boolean, what: string, token: boolean]> = {
  opacity: [/^(?:\d+(?:\.\d+)?|\.\d+)$/, (n) => n >= 0 && n <= 1, 'a number from 0 to 1 or var(--token)', true],
  zIndex: [/^\d+$/, (n) => Number.isInteger(n) && n >= 0 && n <= Z_INDEX_MAX, `an integer from 0 to ${Z_INDEX_MAX} or var(--token)`, true],
  rotate: [/^-?(?:\d+(?:\.\d+)?|\.\d+)deg$/, (n) => Math.abs(n) <= ROTATE_MAX, `degrees from -${ROTATE_MAX} to ${ROTATE_MAX} (a number or a deg value)`, false],
};
/**
 * A character reference: setStyle writes an existing style attribute's text raw, so the HTML
 * parser would decode `&#59` into a `;` that ends the declaration.
 */
const CHAR_REF = /&[#A-Za-z]/;
/** Values that load a resource or run script (url( and its kin, expression(, javascript:, @import). */
const UNSAFE_CSS = /(?:url|src|image|image-set|image-rect|cross-fade|element|expression)\s*\(|javascript:|@import/i;

/** True when a style string would load a resource or run script. Shared with the sidecar's wire check. */
export const isUnsafeStyle = (v: string) => UNSAFE_CSS.test(v);

/** CSS whitespace (space, tab, LF, FF, CR) at either end; trim() would also strip U+00A0 and kin, which CSS keeps. */
const CSS_PAD = /^[ \t\n\f\r]+|[ \t\n\f\r]+$/g;

/**
 * opacity and zIndex: true when `v` is in range, as a number or a plain decimal string, or is a
 * var(--token). rotate: in range as a number or a plain deg string. Other keys are always in
 * range. Shared with the sidecar's wire check.
 */
export function styleInRange(key: string, v: number | string): boolean {
  const range = NUMBER_RANGES[key];
  if (!range) return true;
  if (typeof v === 'number') return range[1](v);
  const t = v.replace(CSS_PAD, '');
  return (range[3] && VAR_TOKEN.test(t)) || (range[0].test(t) && range[1](parseFloat(t)));
}

const kebab = (p: string) => p.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
const cssValue = (v: number | string, key = '') =>
  (typeof v === 'number' ? `${+v.toFixed(3)}${UNITLESS.has(key) ? '' : UNIT[key] ?? 'px'}` : v);

/**
 * A string must be a single declaration's value: outside quoted strings no `;`, braces, angle
 * brackets, line breaks or stray quotes, which would end the declaration (or the attribute)
 * and smuggle in others; anywhere, no character reference and nothing that loads a resource.
 */
function checkStyleValue(key: string, v: unknown) {
  if (v === null || v === undefined) return;
  if (typeof v === 'number') {
    if (STRING_KEYS.has(key)) throw new EditError('bad-style', `${key}: expected a string or null`);
    if (!Number.isFinite(v)) throw new EditError('bad-style', `${key}: not a finite number`);
    return;
  }
  if (typeof v !== 'string') throw new EditError('bad-style', `${key}: expected a number, a string or null`);
  const bare = v.replace(/"[^"\n\r]*"|'[^'\n\r]*'/g, '');
  if (!v.trim() || /[;{}<>"'\n\r\\]/.test(bare) || CHAR_REF.test(v)) throw new EditError('bad-style', `${key}: ${JSON.stringify(v)} is not a single CSS value`);
  if (isUnsafeStyle(v)) throw new EditError('bad-style', `${key}: ${JSON.stringify(v)} may not load a resource or run script`);
}

/** opacity, zIndex and rotate: a number or string must be in range (see styleInRange). */
function checkStyleRange(key: string, v: unknown) {
  const range = NUMBER_RANGES[key];
  if (!range || v === null || v === undefined) return;
  if (!styleInRange(key, v as number | string)) throw new EditError('bad-style', `${key}: expected ${range[2]}`);
}

interface Decl { name: string; start: number; end: number; valueStart: number; valueEnd: number }

/** Split a style attribute value into declarations (`;` inside quotes/parens ignored). */
export function parseDecls(css: string): Decl[] {
  const out: Decl[] = [];
  let depth = 0, q = '', s = 0;
  const flush = (e: number) => {
    const part = css.slice(s, e), c = part.indexOf(':');
    if (c > 0 && part.slice(0, c).trim()) {
      const name = part.slice(0, c).trim().toLowerCase();
      let vs = s + c + 1, ve = e;
      while (vs < ve && /\s/.test(css[vs]!)) vs++;
      while (ve > vs && /\s/.test(css[ve - 1]!)) ve--;
      out.push({ name, start: s, end: e, valueStart: vs, valueEnd: ve });
    }
    s = e + 1;
  };
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]!;
    if (q) { if (ch === '\\') i++; else if (ch === q) q = ''; continue; }
    if (ch === '"' || ch === "'") q = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && !depth) flush(i);
  }
  flush(css.length);
  return out;
}

/** Rewrite a style string: replace values in place, append new properties, drop nulls. */
export function patchStyle(css: string, props: Readonly<Record<string, number | string | null | undefined>>): string {
  let out = css;
  const decls = parseDecls(css);
  const sep = decls[0] && /:\s/.test(css.slice(decls[0].start, decls[0].valueStart)) ? ': ' : ':';
  const edits: { s: number; e: number; t: string }[] = [];
  const appends: string[] = [];
  for (const [key, v] of Object.entries(props)) {
    if (v === undefined) continue;
    const name = kebab(key);
    const d = [...decls].reverse().find((x) => x.name === name);
    if (d && v === null) {
      // drop every declaration of it, each with its own ';' (the one ending it, or the one before it if last)
      for (const x of decls.filter((y) => y.name === name)) {
        let s = x.start;
        const e = x.end < css.length ? x.end + 1 : x.end;
        if (x.end >= css.length) { const prev = css.lastIndexOf(';', x.start - 1); if (prev >= 0 && !css.slice(prev + 1, x.start).trim() && !edits.some((q) => q.e > prev)) s = prev; }
        edits.push({ s, e, t: '' });
      }
    } else if (d && v !== null) edits.push({ s: d.valueStart, e: d.valueEnd, t: cssValue(v, key) });
    else if (v !== null) appends.push(`${name}${sep}${cssValue(v, key)}`);
  }
  edits.sort((a, b) => b.s - a.s);
  for (const x of edits) out = out.slice(0, x.s) + x.t + out.slice(x.e);
  if (appends.length) {
    const trimmed = out.replace(/\s+$/, ''), tail = out.slice(trimmed.length);
    const join = sep === ': ' ? '; ' : ';';
    out = trimmed + (trimmed && !trimmed.endsWith(';') ? join : trimmed.endsWith(';') && sep === ': ' ? ' ' : '') + appends.join(join) + tail;
  }
  return out;
}

/**
 * Set STYLE_KEYS properties in #id's inline style. Numbers are px (fontWeight, opacity, zIndex: unitless; rotate: deg),
 * strings CSS values; null removes (every occurrence).
 */
export function setStyle(scene: SourceFile, id: string, props: StyleProps): Edit {
  for (const [k, v] of Object.entries(props)) {
    if (!(STYLE_KEYS as readonly string[]).includes(k)) throw new EditError('bad-style', `setStyle cannot set ${k}`);
    checkStyleValue(k, v);
    if (k === 'position' && v != null && !POSITIONS.has(v as string)) throw new EditError('bad-style', `position: ${JSON.stringify(v)} is not relative, absolute or static`);
    if (k === 'borderStyle' && v != null && !BORDER_STYLES.has(v as string)) throw new EditError('bad-style', `borderStyle: ${JSON.stringify(v)} is not solid, dashed, dotted or none`);
    checkStyleRange(k, v);
  }
  return styleEdit(scene, byId(scene, id), props as Record<string, number | string | null | undefined>);
}

/** Patches an element's inline style (see patchStyle); the props are not checked here. */
export function styleEdit(scene: SourceFile, el: SceneElement, props: Readonly<Record<string, number | string | null | undefined>>): Edit {
  const text = scene.text;
  const loc = el.loc.attrs?.style;
  const vr = loc ? attrValueRange(text, loc) : null;
  if (loc && vr) {
    const next = patchStyle(text.slice(vr.start, vr.end), props);
    if (!vr.quote) return edit(scene, [vr.start, vr.end], `"${next.split('"').join('&quot;')}"`);
    // `next` is raw attribute text (entities kept as written): escape only the quote.
    return edit(scene, [vr.start, vr.end], next.split(vr.quote).join(vr.quote === "'" ? "&#39;" : "&quot;"));
  }
  const next = patchStyle('', props);
  if (!next) return makeEdit({ [scene.path]: text }, []);
  if (loc) return edit(scene, [loc.startOffset, loc.endOffset], `style="${escAttr(next, '"')}"`);
  const at = insertPoint(text, el);
  return edit(scene, [at, at], ` style="${escAttr(next, '"')}"`);
}

export interface ArrowProps {
  from: ArrowPoint;
  to: ArrowPoint;
  head?: ArrowHead | undefined;
  width?: number | undefined;
}

/** The value range of attribute `name` on `el`; an arrow without it was hand edited. */
function arrowAttrValue(scene: SourceFile, el: SceneElement, name: string): { start: number; end: number } {
  const loc = el.loc.attrs?.[name];
  const vr = loc ? attrValueRange(scene.text, loc) : null;
  if (!vr) throw new EditError('arrow-edited', `#${el.id} has no ${name} value; it was edited by hand`);
  return vr;
}

function newArrowParts(from: ArrowPoint, to: ArrowPoint, opts: { head: ArrowHead; width: number }): ArrowParts {
  try {
    return arrowParts(from, to, opts);
  } catch (e) {
    throw new EditError('bad-arrow', (e as Error).message);
  }
}

/**
 * Move the endpoints of the x-arrow #id (and change its head or width when given), as one
 * edit: the box through its inline style, viewBox and data-head, and the generated inside.
 * Every other attribute is kept. Refuses 'not-arrow' and 'arrow-edited' (hand-edited insides).
 */
export function setArrow(scene: SourceFile, id: string, props: ArrowProps): Edit {
  const el = byId(scene, id), text = scene.text;
  if (!el.attrs.get('class')?.split(/\s+/).includes('x-arrow')) throw new EditError('not-arrow', `#${id} is not an arrow`);
  const st = el.loc.startTag, et = el.loc.endTag;
  const cur = st && et ? readArrow(text.slice(st.startOffset, et.endOffset)) : null;
  if (!st || !et || !cur) throw new EditError('arrow-edited', `#${id} was edited by hand; edit its markup instead`);
  const head = props.head ?? cur.head;
  const parts = newArrowParts(props.from, props.to, { head, width: props.width ?? cur.width });
  const style = arrowAttrValue(scene, el, 'style');
  const { x, y, w, h } = parts.box;
  const ranges: [{ start: number; end: number }, string][] = [
    [arrowAttrValue(scene, el, 'data-head'), head],
    [arrowAttrValue(scene, el, 'viewbox'), parts.viewBox],
    [style, patchStyle(text.slice(style.start, style.end), { left: x, top: y, width: w, height: h })],
    [{ start: st.endOffset, end: et.startOffset }, parts.inner],
  ];
  const patches = ranges.map(([r, newText]) => ({ file: scene.path, range: [r.start, r.end] as [number, number], newText }));
  checkArrowResult(text.slice(st.startOffset, et.endOffset), st.startOffset, patches, { from: props.from, to: props.to, head, width: props.width ?? cur.width });
  return makeEdit({ [scene.path]: text }, patches);
}

/**
 * Refuse 'arrow-edited' unless the patched element reads back as the arrow asked for. patchStyle
 * edits raw style text (the last declaration of a name) while readArrow reads the decoded style
 * (the first), so an entity-written or repeated left/top would otherwise leave a misplaced arrow.
 */
function checkArrowResult(slice: string, at: number, patches: readonly Patch[], want: ArrowSpec): void {
  const local = patches.map((p) => ({ ...p, range: [p.range[0] - at, p.range[1] - at] as [number, number] }));
  const got = readArrow(applyPatches(slice, local));
  const r = (p: ArrowPoint) => ({ x: Math.round(p.x * 100) / 100 || 0, y: Math.round(p.y * 100) / 100 || 0 });
  const same = (a: ArrowPoint, b: ArrowPoint) => a.x === b.x && a.y === b.y;
  if (!got || !same(got.from, r(want.from)) || !same(got.to, r(want.to)) || got.head !== want.head || got.width !== want.width) {
    throw new EditError('arrow-edited', 'the arrow\'s style was edited by hand; edit its markup instead');
  }
}

// ---------------------------------------------------------------------------------------
// Addresses of elements without an id (the canvas's drill-down into a card's title, say).
//
// An address is the nearest ancestor with an id, then one step per element down to the
// target: `g1>div.t`, `c4>p.sub`, `g1>div.mini>div.ico`, `c6>div.row:2`. A step is the tag,
// the first class when it is a plain name (letters, digits, `_`, `-`), and `:n` when it is the
// n-th (0-based, n > 0) sibling with that tag and class. `>` cannot appear in the ids the app
// writes, so an id containing it is an address. canvas.js computes the same addresses.
// Steps are always lowercase; a step matches a tag case-insensitively, so `foreignobject` and
// `lineargradient` name the camelCase SVG elements parse5 reports as foreignObject and
// linearGradient (and the browser as the same, before canvas.js lowercases them).

export interface AddressStep { tag: string; cls: string; n: number }

/** True when `id` is an element address rather than an id. */
export const isAddress = (id: string) => id.includes('>');

/** The class an address step names: the first class when it is a plain name, else ''. */
export const stepClass = (cls: string | undefined | null) => {
  const first = (cls ?? '').trim().split(/\s+/)[0] ?? '';
  return /^[A-Za-z_][\w-]*$/.test(first) ? first : '';
};

/** Splits an address; null when it is not one. */
export function parseAddress(address: string): { base: string; steps: AddressStep[] } | null {
  const parts = address.split('>');
  if (parts.length < 2 || !parts[0]) return null;
  const steps: AddressStep[] = [];
  for (const p of parts.slice(1)) {
    const m = /^([a-z][a-z0-9-]*)(?:\.([A-Za-z_][\w-]*))?(?::(\d+))?$/.exec(p);
    if (!m) return null;
    steps.push({ tag: m[1]!, cls: m[2] ?? '', n: m[3] ? Number(m[3]) : 0 });
  }
  return { base: parts[0], steps };
}

/**
 * The source element an address names, and its recording key (`#base/i/j`, record.ts
 * elementKey). Throws EditError 'bad-address', 'no-element', or 'stale-path' when the source
 * has no such element (it was generated at runtime, or the source changed).
 */
export function resolveAddress(scene: SourceFile, address: string): { el: SceneElement; key: string } {
  const els = sceneElements(scene.text);
  const { at, key } = addressIndex(scene, els, address);
  return { el: els[at]!, key };
}

/** resolveAddress over elements already parsed from `scene`: the index in `els` and the key. */
export function addressIndex(scene: SourceFile, els: readonly SceneElement[], address: string): { at: number; key: string } {
  const a = parseAddress(address);
  if (!a) throw new EditError('bad-address', `"${address}" is not an element address`);
  const bases = els.flatMap((e, i) => (e.id === a.base ? [i] : []));
  if (!bases.length) throw new EditError('no-element', `no element #${a.base} in ${scene.path}`);
  if (bases.length > 1) throw new EditError('duplicate-element', `#${a.base} occurs ${bases.length} times in ${scene.path}`);
  let cur = bases[0]!;
  const key = ['#' + a.base];
  for (const s of a.steps) {
    const kids = els.flatMap((e, i) => (e.parent === cur ? [i] : []));
    const same = kids.filter((i) => els[i]!.tag.toLowerCase() === s.tag && stepClass(els[i]!.attrs.get('class')) === s.cls);
    const next = same[s.n];
    if (next === undefined) {
      throw new EditError('stale-path', `${address} is not in ${scene.path} (the film may have generated it, or the source changed); give it an id in the scene to edit it`);
    }
    key.push(String(kids.indexOf(next)));
    cur = next;
  }
  const id = els[cur]!.id;
  if (id) throw new EditError('stale-path', `${address} has the id #${id} in ${scene.path}; edit it by its id`);
  return { at: cur, key: key.join('/') };
}

/** A readable id for an addressed element, unique among `taken`: `g1-t`, `c4-sub-2`. */
export function newIdFor(address: string, taken: ReadonlySet<string>): string {
  const a = parseAddress(address);
  if (!a) throw new EditError('bad-address', `"${address}" is not an element address`);
  const last = a.steps[a.steps.length - 1]!;
  const stem = `${a.base}-${last.cls || last.tag}`.replace(/[^\w-]/g, '-');
  let id = stem;
  for (let n = 2; taken.has(id); n++) id = `${stem}-${n}`;
  return id;
}

/**
 * Gives the addressed element an id: returns the scene as it would be with ` id="..."` added
 * to the element's start tag, the id, and the element's recording key before the change.
 */
export function assignId(scene: SourceFile, address: string, taken: ReadonlySet<string>): { scene: SourceFile; id: string; key: string } {
  const { el, key } = resolveAddress(scene, address);
  const id = newIdFor(address, taken);
  const st = el.loc.startTag!;
  // right after the tag name, so the id reads first: <div id="g1-t" class="t">
  const at = st.startOffset + 1 + el.tag.length;
  const text = scene.text.slice(0, at) + ` id="${id}"` + scene.text.slice(at);
  return { scene: { path: scene.path, text }, id, key };
}

// ---------------------------------------------------------------------------------------
// Restacking: an element moves among its element siblings (later siblings paint on top).

/** Where reorderElement moves an element: an end, one step, or a final sibling index. */
export type StackTo = 'front' | 'back' | 'forward' | 'backward' | { index: number };

/** An element's block: from its line start when only indentation precedes it, to its end. */
function block(text: string, el: SceneElement): [number, number] {
  let s = el.loc.startOffset;
  while (s > 0 && (text[s - 1] === ' ' || text[s - 1] === '\t')) s--;
  return [s === 0 || text[s - 1] === '\n' ? s : el.loc.startOffset, el.loc.endOffset];
}

const STEPS = ['front', 'back', 'forward', 'backward'] as const;

/** The sibling index `to` names for the element at `at` of `count` siblings. */
function stackTarget(to: StackTo, at: number, count: number): number {
  if (typeof to === 'object' && to !== null) {
    if (!Number.isInteger(to.index) || to.index < 0 || to.index >= count) {
      throw new EditError('bad-index', `index ${String(to.index)} is not a sibling index in 0..${count - 1}`);
    }
    return to.index;
  }
  if (typeof to !== 'string' || !(STEPS as readonly string[]).includes(to)) {
    throw new EditError('bad-order', `"${String(to)}" is not front, back, forward, backward or {index}`);
  }
  switch (to as (typeof STEPS)[number]) {
    case 'front': return count - 1;
    case 'back': return 0;
    case 'forward': return Math.min(at + 1, count - 1);
    case 'backward': return Math.max(at - 1, 0);
  }
}

/**
 * Siblings can be moved by source ranges only when their source order is their DOM order and
 * their ranges are disjoint. Foster-parented content (a <p> written inside <table>) breaks both.
 */
function checkReorderable(sibs: readonly SceneElement[], id: string): void {
  for (let i = 1; i < sibs.length; i++) {
    if (sibs[i - 1]!.loc.endOffset > sibs[i]!.loc.startOffset) {
      throw new EditError('not-reorderable', `the siblings of #${id} do not appear in source order (malformed markup such as content inside <table>); fix the source first`);
    }
  }
}

/** Whitespace from `at` onward, up to and including its first newline. */
function wsAfter(text: string, at: number, limit: number): number {
  let i = at;
  while (i < limit && /\s/.test(text[i]!)) {
    i++;
    if (text[i - 1] === '\n') break;
  }
  return i;
}

/** Whitespace before `at`, back to and including its last newline. */
function wsBefore(text: string, at: number, limit: number): number {
  let i = at;
  while (i > limit && /\s/.test(text[i - 1]!)) {
    i--;
    if (text[i] === '\n') break;
  }
  return i;
}

/**
 * Move #id among its element siblings to `to`. The element's block (with its indentation)
 * moves together with the whitespace that separated it from its neighbour, in two
 * non-overlapping patches. Text, comments and stray tags between siblings stay in place, so
 * only the element order changes. An element already there gives an empty edit.
 */
export function reorderElement(scene: SourceFile, id: string, to: StackTo): Edit {
  const el = byId(scene, id), text = scene.text;
  const els = sceneElements(text);
  const me = els.findIndex((e) => e.loc.startOffset === el.loc.startOffset);
  const sibs = els.filter((e) => e.parent === els[me]!.parent);
  const at = sibs.findIndex((e) => e.loc.startOffset === el.loc.startOffset);
  const t = stackTarget(to, at, sibs.length);
  if (t === at) return makeEdit({ [scene.path]: text }, []);
  checkReorderable(sibs, id);
  const [s, e] = block(text, el), body = text.slice(s, e);
  const [ys, ye] = block(text, sibs[t]!);
  if (t > at) {
    const cut = wsAfter(text, e, block(text, sibs[at + 1]!)[0]), sep = text.slice(e, cut);
    return makeEdit({ [scene.path]: text }, [
      { file: scene.path, range: [s, cut], newText: '' },
      { file: scene.path, range: [ye, ye], newText: sep + body },
    ]);
  }
  const cut = wsBefore(text, s, block(text, sibs[at - 1]!)[1]), sep = text.slice(cut, s);
  return makeEdit({ [scene.path]: text }, [
    { file: scene.path, range: [cut, e], newText: '' },
    { file: scene.path, range: [ys, ys], newText: body + sep },
  ]);
}

export interface PasteElementArgs {
  /** The new id of the pasted root; each descendant id d becomes `${id}-${d}`. */
  id: string;
  /** The id of the .scene element the copy goes in (as its last child). */
  root: string;
  /** Exactly one element, which must pass checkFragment(html, 'element'). */
  html: string;
  dx: number;
  dy: number;
  made?: MadeBy;
}

const PASTE_ID = /^[A-Za-z_][\w-]*$/;

/** The fragment's single top-level element; anything else around it is refused. */
function pasteRoot(html: string): SceneElement[] {
  const els = sceneElements(html);
  const tops = els.filter((e) => e.parent === -1);
  if (tops.length !== 1) throw new EditError('unsafe-html', `a paste needs exactly one top-level element, not ${tops.length}`);
  const { startOffset, endOffset, endTag } = tops[0]!.loc;
  if (html.slice(0, startOffset).trim() || html.slice(endOffset).trim()) throw new EditError('unsafe-html', 'a paste allows nothing outside its element');
  if (!endTag && !VOID_TAGS.has(tops[0]!.tag)) throw new EditError('unsafe-html', 'the pasted element is not closed');
  return els;
}

/** The fragment with the root's id set to `id` and each descendant id d renamed `${id}-${d}`. */
function renameIds(html: string, els: readonly SceneElement[], id: string): string {
  const patches = els.flatMap((e, i): Patch[] => {
    const loc = e.loc.attrs?.id;
    const vr = loc ? attrValueRange(html, loc) : null;
    // an empty id="" names nothing, so it is left as it is (newIds skips it too)
    if (i > 0 && !e.id) return [];
    const next = i === 0 ? id : `${id}-${e.id}`;
    // `next` holds the decoded id, so it is always written quoted and escaped, never raw
    if (vr) return [{ file: '', range: [vr.start, vr.end], newText: vr.quote ? escAttr(next, vr.quote) : `"${escAttr(next, '"')}"` }];
    if (loc) return [{ file: '', range: [loc.startOffset, loc.endOffset], newText: `id="${escAttr(next, '"')}"` }];
    if (i > 0) return [];
    const at = e.loc.startTag!.startOffset + 1 + e.tag.length;
    return [{ file: '', range: [at, at], newText: ` id="${id}"` }];
  });
  return applyPatches(html, patches);
}

const PX = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)px$|^[+-]?0$/;
const IMPORTANT = /\s*!\s*important\s*$/i;

/** A left or top value moved by `d` px: px (or 0) adds, anything else goes through calc(). */
function movedValue(v: string, d: number): number | string {
  const m = PX.exec(v);
  return m ? Number(m[1] ?? 0) + d : `calc(${v} + ${d}px)`;
}

/** movedValue, with a trailing !important kept outside the new value. */
function offsetValue(v: string | undefined, d: number): number | string | undefined {
  if (!d) return undefined;
  if (v === undefined) return d;
  // raw entity text would be decoded once more by the browser, so it is never moved
  if (/&[#A-Za-z]/.test(v)) throw new EditError('bad-style', `${JSON.stringify(v)} holds a character reference`);
  const imp = IMPORTANT.exec(v);
  if (!imp) return movedValue(v, d);
  const moved = movedValue(v.slice(0, imp.index), d);
  return `${typeof moved === 'number' ? `${moved}px` : moved} !important`;
}

/** Throws unsafe-html, naming the offender, unless `html` passes checkFragment(html, 'element'). */
function assertSafe(html: string): void {
  const r = checkFragment(html, 'element');
  if (!('ok' in r)) throw new EditError('unsafe-html', r.detail);
}

/** The root's style declarations as raw source text, the same text patchStyle rewrites. */
function rawDecls(html: string): Map<string, string> {
  const loc = sceneElements(html)[0]!.loc.attrs?.style;
  const vr = loc ? attrValueRange(html, loc) : null;
  const css = vr ? html.slice(vr.start, vr.end) : '';
  return new Map(parseDecls(css).map((d) => [d.name, css.slice(d.valueStart, d.valueEnd)]));
}

/** The checks pasteElement makes on its id and fragment, then the fragment, its elements and its id map. */
function checkedPaste(id: string, raw: string): { html: string; els: SceneElement[]; map: [string | null, string][] } {
  if (!PASTE_ID.test(id)) throw new EditError('bad-id', `bad id "${id}"`);
  assertSafe(raw);
  const html = raw.trim();
  const els = pasteRoot(html);
  const map: [string | null, string][] = [[els[0]!.id || null, id], ...els.slice(1).flatMap((e): [string, string][] => (e.id ? [[e.id, `${id}-${e.id}`]] : []))];
  if (new Set(map.map(([, n]) => n)).size < map.length) throw new EditError('duplicate-id', 'the pasted element repeats an id');
  return { html, els, map };
}

/**
 * The ids pasteElement(…, {id, html}) writes, as [old id, new id] in document order: the root's id
 * (null when it had none) becomes `id`, and each descendant id d becomes `${id}-${d}`. Throws the
 * EditError pasteElement throws for the same id and fragment.
 */
export function pasteIdPairs(id: string, html: string): [string | null, string][] {
  return checkedPaste(id, html).map;
}

/**
 * The ids a paste of `html` as `id` would give: the root's, then each descendant's `${id}-${d}`.
 * Throws unsafe-html (or duplicate-id) exactly as pasteElement does, so a caller checking these ids
 * against other scenes sees the same refusal first and reads the same parse.
 */
export function pasteIds(html: string, id: string): string[] {
  return pasteIdPairs(id, html).map(([, n]) => n);
}

/**
 * Paste a copied element into the .scene element #root: ids renamed (see PasteElementArgs),
 * data-made on the root set to `made` (default 'app'), left and top offset by dx and dy.
 */
export function pasteElement(scene: SourceFile, args: PasteElementArgs): Edit {
  const { id, root, dx, dy, made = 'app' } = args;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new EditError('bad-style', 'dx and dy must be finite numbers');
  const { html, els, map } = checkedPaste(id, args.html);
  const parent = sceneRoot(scene, root, map.map(([, n]) => n));
  const step = (f: SourceFile, e: Edit): SourceFile => ({ path: f.path, text: applyPatches(f.text, e.patches) });
  const renamed = { path: scene.path, text: renameIds(html, els, id) };
  const frag = step(renamed, setAttr(renamed, id, 'data-made', made));
  const decls = rawDecls(frag.text);
  const moved = step(frag, setStyle(frag, id, { left: offsetValue(decls.get('left'), dx), top: offsetValue(decls.get('top'), dy) }));
  // a final guard: no rewrite above may bring in what checkFragment refuses
  assertSafe(moved.text);
  const patch = insertChildPatch(scene, parent, moved.text);
  checkPasted(scene, patch, moved.text, id, parent);
  return makeEdit({ [scene.path]: scene.text }, [patch]);
}

/** Re-parses the pasted scene: #id must be one child of the root spanning exactly the inserted text. */
function checkPasted(scene: SourceFile, patch: Patch, frag: string, id: string, parent: SceneElement): void {
  const els = sceneElements(applyPatches(scene.text, [patch]));
  const start = patch.range[0] + patch.newText.indexOf(frag);
  const mine = els.filter((e) => e.id === id);
  const el = mine[0];
  const isExact = mine.length === 1 && el!.loc.startOffset === start && el!.loc.endOffset === start + frag.length;
  const up = el && el.parent >= 0 ? els[el.parent] : undefined;
  if (!isExact || up?.loc.startOffset !== parent.loc.startOffset) {
    throw new EditError('unsafe-html', `the pasted element does not parse as one child of #${parent.id} in place`);
  }
}
