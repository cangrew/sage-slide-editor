// edit-group.ts: groupElements wraps sibling elements in an x-group div. The wrapper takes
// the place of the last member (the topmost in paint order), so a non-member between members
// stays below it; each member's left and top are rebased to the wrapper's box.
// ungroupElement removes a wrapper's tags and rebases its children to the wrapper's parent.
import { sceneElements, type SceneElement } from './html.ts';
import type { SourceFile } from './load.ts';
import { patchStyle, setStyle } from './edit-html.ts';
import { applyPatches, EditError, makeEdit, type Edit } from './patch.ts';

export interface GroupBox { left: number; top: number; width: number; height: number }

export interface GroupOptions {
  /** The members (any order; they are moved in document order). */
  ids: readonly string[];
  /** The new wrapper's id. */
  id: string;
  /** The wrapper's box in its parent's coordinates. */
  box: GroupBox;
  /** Each member's left and top inside the wrapper. */
  children: Readonly<Record<string, { left: number; top: number }>>;
  /** Who made the wrapper (data-made); default app. */
  made?: 'app' | 'claude';
}

function memberOf(els: readonly SceneElement[], scene: SourceFile, id: string): SceneElement {
  const found = els.filter((e) => e.id === id);
  if (!found.length) throw new EditError('no-element', `no element #${id} in ${scene.path}`);
  if (found.length > 1) throw new EditError('duplicate-element', `#${id} occurs ${found.length} times in ${scene.path}`);
  return found[0]!;
}

/** The member's source with left and top set to its place inside the wrapper. */
function rebased(scene: SourceFile, el: SceneElement, id: string, pos: { left: number; top: number }): string {
  const own = { path: scene.path, text: scene.text.slice(el.loc.startOffset, el.loc.endOffset) };
  return applyPatches(own.text, setStyle(own, id, { left: pos.left, top: pos.top }).patches);
}

/** The whitespace that starts the line `at` is on, or '' when text precedes it. */
function indentAt(text: string, at: number): string {
  const lineStart = text.lastIndexOf('\n', at - 1) + 1;
  const lead = text.slice(lineStart, at);
  return /^[ \t]*$/.test(lead) ? lead : '';
}

/** Start of the whitespace run that ends at `at`. */
function wsStart(text: string, at: number): number {
  let s = at;
  while (s > 0 && /\s/.test(text[s - 1]!)) s--;
  return s;
}

/** The member's position in children, own keys only (a prototype key is not a position). */
function positionOf(children: GroupOptions['children'], id: string): { left: number; top: number } {
  const pos = Object.hasOwn(children, id) ? children[id] : undefined;
  if (!pos || !Number.isFinite(pos.left) || !Number.isFinite(pos.top)) {
    throw new EditError('bad-children', `no position for #${id} in children`);
  }
  return pos;
}

const ID_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;

const MADE: ReadonlySet<unknown> = new Set([undefined, 'app', 'claude']);

/** Refuse ids, children or made of the wrong shape (RPC params arrive as untrusted JSON). */
function checkShapes(opts: GroupOptions): void {
  if (!Array.isArray(opts.ids)) throw new EditError('bad-ids', 'ids must be an array of member ids');
  const kids: unknown = opts.children;
  if (typeof kids !== 'object' || kids === null || Array.isArray(kids)) {
    throw new EditError('bad-children', 'children must be a map from member id to position');
  }
  if (!MADE.has(opts.made)) throw new EditError('bad-made', `made must be app or claude, not ${JSON.stringify(opts.made)}`);
}

/** Refuse a malformed or taken wrapper id, a non-finite box, or a children key that is not a member. */
function checkOptions(els: readonly SceneElement[], opts: GroupOptions, taken: ReadonlySet<string>): void {
  checkShapes(opts);
  if (!ID_RE.test(opts.id)) throw new EditError('bad-id', `bad wrapper id "${opts.id}"`);
  if (taken.has(opts.id) || els.some((e) => e.id === opts.id)) throw new EditError('id-taken', `#${opts.id} is already in use`);
  const { left, top, width, height } = opts.box;
  if (![left, top, width, height].every(Number.isFinite) || width < 0 || height < 0) {
    throw new EditError('bad-box', 'the wrapper box needs finite numbers and a non-negative size');
  }
  const extra = Object.keys(opts.children).filter((k) => !opts.ids.includes(k));
  if (extra.length) throw new EditError('bad-children', `children names non-members ${extra.map((k) => `#${k}`).join(', ')}`);
}

/** Indices of the element's ancestors, nearest first. */
function ancestors(els: readonly SceneElement[], i: number): number[] {
  const out: number[] = [];
  for (let p = els[i]!.parent; p >= 0; p = els[p]!.parent) out.push(p);
  return out;
}

/** Refuse nested members, members inside an svg, and members that do not share one parent. */
function checkMembers(els: readonly SceneElement[], members: readonly { id: string; el: SceneElement }[]): void {
  const idx = members.map(({ el }) => els.indexOf(el)), set = new Set(idx);
  members.forEach(({ id }, k) => {
    const up = ancestors(els, idx[k]!);
    if (up.some((a) => set.has(a))) throw new EditError('nested-member', `#${id} is inside another member`);
    if (up.some((a) => els[a]!.tag === 'svg')) throw new EditError('in-svg', `#${id} is inside an svg`);
  });
  if (new Set(members.map(({ el }) => el.parent)).size > 1) throw new EditError('not-siblings', 'the members do not share one parent');
}

/**
 * Refuse unless the patched text reparses with the wrapper under the members' old parent and
 * every member inside the wrapper (a div in a p, table, ul or select is moved by the parser).
 */
function checkReparse(text: string, edit: Edit, opts: GroupOptions, parentStart: number): void {
  const before = sceneElements(text).length;
  const els = sceneElements(applyPatches(text, edit.patches));
  const at = (id: string) => els.findIndex((e) => e.id === id);
  const g = at(opts.id), parent = els[els[g]?.parent ?? -1];
  const parentOk = g >= 0 && (parent ? parent.loc.startOffset : -1) === parentStart;
  if (els.length !== before + 1 || !parentOk || opts.ids.some((id) => els[at(id)]?.parent !== g)) {
    throw new EditError('bad-parent', `a div wrapper would not stay in place around ${opts.ids.map((i) => `#${i}`).join(', ')}`);
  }
}

/**
 * Wrap the members in `<div id class="x-group" data-made style>`. `taken` holds the ids
 * already in use elsewhere in the talk; the scene's own ids are checked too.
 */
export function groupElements(scene: SourceFile, opts: GroupOptions, taken: ReadonlySet<string>): Edit {
  const text = scene.text, els = sceneElements(text);
  checkOptions(els, opts, taken);
  if (new Set(opts.ids).size !== opts.ids.length) throw new EditError('duplicate-member', 'a member id is repeated in ids');
  const members = opts.ids
    .map((id) => ({ id, el: memberOf(els, scene, id) }))
    .sort((a, b) => a.el.loc.startOffset - b.el.loc.startOffset);
  const last = members[members.length - 1];
  if (!last) throw new EditError('no-members', 'groupElements needs at least one member');
  checkMembers(els, members);
  const indent = indentAt(text, last.el.loc.startOffset), eol = text.includes('\r\n') ? '\r\n' : '\n';
  const inner = members.map(({ id, el }) => `${eol}${indent}  ${rebased(scene, el, id, positionOf(opts.children, id))}`);
  const { left, top, width, height } = opts.box;
  const style = patchStyle('', { position: 'absolute', left, top, width, height });
  const wrapper = `<div id="${opts.id}" class="x-group" data-made="${opts.made ?? 'app'}" style="${style}">${inner.join('')}${eol}${indent}</div>`;
  const removals = members.slice(0, -1).map(({ el }) => ({
    file: scene.path, range: [wsStart(text, el.loc.startOffset), el.loc.endOffset] as [number, number], newText: '',
  }));
  const place = { file: scene.path, range: [last.el.loc.startOffset, last.el.loc.endOffset] as [number, number], newText: wrapper };
  const edit = makeEdit({ [scene.path]: text }, [...removals, place]);
  checkReparse(text, edit, opts, els[last.el.parent]?.loc.startOffset ?? -1);
  return edit;
}

export interface UngroupOptions {
  /** The wrapper's id. */
  id: string;
  /** Each child's left and top in the wrapper's parent; one entry per child, no others. */
  children: GroupOptions['children'];
}

/** Style keys a wrapper may carry: anything else would change how its children lay out. */
const WRAPPER_KEYS = new Set(['position', 'left', 'top', 'width', 'height']);
const ROTATE_KEYS = new Set(['rotate', 'transform']);

/** A value the app writes for an allowed key: a keyword or a plain number with a unit. */
const PLAIN_VALUE = /^(?:[a-z]+|-?(?:\d+\.?\d*|\.\d+)[a-z%]*)$/i;

/**
 * The wrapper's declarations as the browser reads them. Comments are stripped the way CSS
 * does; any quote, paren, brace or escape left makes a value not plain and so is refused,
 * which is what keeps this plain split on ';' exact.
 */
function wrapperDecls(style: string): { name: string; value: string }[] {
  return style.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ').split(';')
    .map((d) => d.trim()).filter(Boolean)
    .map((d) => ({ name: d.slice(0, Math.max(d.indexOf(':'), 0)).trim().toLowerCase(), value: d.slice(d.indexOf(':') + 1).trim() }));
}

function checkWrapperStyle(el: SceneElement): void {
  const decls = wrapperDecls(el.attrs.get('style') ?? '');
  const rotated = decls.find((d) => ROTATE_KEYS.has(d.name));
  if (rotated) throw new EditError('group-rotated', `#${el.id} is rotated or transformed (${rotated.name})`);
  for (const { name, value } of decls) {
    if (!WRAPPER_KEYS.has(name) || !PLAIN_VALUE.test(value)) {
      throw new EditError('group-styled', `#${el.id} has style ${JSON.stringify(`${name}:${value}`)}, which its children would lose`);
    }
  }
}

/** The wrapper's direct children, each with an id. */
function childrenOf(els: readonly SceneElement[], wrapper: SceneElement): { id: string; el: SceneElement }[] {
  const g = els.indexOf(wrapper);
  const kids = els.filter((e) => e.parent === g);
  if (!kids.length) throw new EditError('no-members', `#${wrapper.id} has no child elements`);
  return kids.map((el) => {
    if (!el.id) throw new EditError('child-no-id', `a <${el.tag}> child of #${wrapper.id} has no id`);
    return { id: el.id, el };
  });
}

/** Refuse a children map whose own keys are not exactly the child ids. */
function checkChildrenMap(children: UngroupOptions['children'], ids: readonly string[]): void {
  const extra = Object.keys(children).filter((k) => !ids.includes(k));
  if (extra.length) throw new EditError('bad-children', `children names non-children ${extra.map((k) => `#${k}`).join(', ')}`);
}

/**
 * The text between the children: each gap must be whitespace (no text, no comments). A gap
 * holding a line break keeps its breaks and its last line takes the wrapper's indent; an
 * inline gap is kept.
 */
function gapsOf(text: string, inner: [number, number], kids: readonly { el: SceneElement }[], indent: string): string[] {
  const bounds = [inner[0], ...kids.flatMap(({ el }) => [el.loc.startOffset, el.loc.endOffset]), inner[1]];
  const gaps = [];
  for (let i = 0; i < bounds.length; i += 2) {
    const gap = text.slice(bounds[i], bounds[i + 1]);
    if (/\S/.test(gap)) throw new EditError('group-text', `the wrapper holds text or a comment: ${JSON.stringify(gap.trim().slice(0, 40))}`);
    gaps.push(gap);
  }
  return gaps.slice(1, -1).map((g) => (/[\r\n]/.test(g) ? g.replace(/[ \t]*$/, indent) : g));
}

/**
 * Refuse unless the patched text reparses with the wrapper gone, one element fewer and every
 * child under the wrapper's old parent (removing a div can let a p or table swallow them).
 */
function checkUngroupReparse(text: string, edit: Edit, id: string, ids: readonly string[], parentStart: number): void {
  const before = sceneElements(text).length;
  const els = sceneElements(applyPatches(text, edit.patches));
  const parentAt = (kid: string) => els[els.find((e) => e.id === kid)?.parent ?? -1]?.loc.startOffset ?? -1;
  if (els.length !== before - 1 || els.some((e) => e.id === id) || ids.some((kid) => parentAt(kid) !== parentStart)) {
    throw new EditError('bad-parent', `removing #${id} would move its children out of its parent`);
  }
}

/** Replace the wrapper with its children, each rebased to the position given in children. */
export function ungroupElement(scene: SourceFile, opts: UngroupOptions): Edit {
  const text = scene.text, els = sceneElements(text);
  const wrapper = memberOf(els, scene, opts.id);
  if (wrapper.tag !== 'div') throw new EditError('bad-parent', `#${opts.id} is a <${wrapper.tag}>, not a div`);
  checkWrapperStyle(wrapper);
  const { startTag, endTag } = wrapper.loc;
  if (!startTag || !endTag) throw new EditError('bad-parent', `#${opts.id} has no closing tag`);
  const kids = childrenOf(els, wrapper);
  const indent = indentAt(text, wrapper.loc.startOffset);
  const gaps = gapsOf(text, [startTag.endOffset, endTag.startOffset], kids, indent);
  checkChildrenMap(opts.children, kids.map((k) => k.id));
  const moved = kids.map(({ id, el }, i) => (i ? gaps[i - 1] : '') + rebased(scene, el, id, positionOf(opts.children, id)));
  const range: [number, number] = [wrapper.loc.startOffset, wrapper.loc.endOffset];
  const edit = makeEdit({ [scene.path]: text }, [{ file: scene.path, range, newText: moved.join('') }]);
  checkUngroupReparse(text, edit, opts.id, kids.map((k) => k.id), els[wrapper.parent]?.loc.startOffset ?? -1);
  return edit;
}
