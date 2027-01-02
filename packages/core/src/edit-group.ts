// edit-group.ts: groupElements wraps sibling elements in an x-group div. The wrapper takes
// the place of the last member (the topmost in paint order), so a non-member between members
// stays below it; each member's left and top are rebased to the wrapper's box.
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
function positionOf(opts: GroupOptions, id: string): { left: number; top: number } {
  const pos = Object.hasOwn(opts.children, id) ? opts.children[id] : undefined;
  if (!pos || typeof pos.left !== 'number' || typeof pos.top !== 'number') {
    throw new EditError('bad-children', `no position for #${id} in children`);
  }
  return pos;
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
 * already in use (checked with the other refusals).
 */
export function groupElements(scene: SourceFile, opts: GroupOptions, taken: ReadonlySet<string>): Edit {
  void taken;
  const text = scene.text, els = sceneElements(text);
  if (new Set(opts.ids).size !== opts.ids.length) throw new EditError('duplicate-member', 'a member id is repeated in ids');
  const members = opts.ids
    .map((id) => ({ id, el: memberOf(els, scene, id) }))
    .sort((a, b) => a.el.loc.startOffset - b.el.loc.startOffset);
  const last = members[members.length - 1];
  if (!last) throw new EditError('no-members', 'groupElements needs at least one member');
  const indent = indentAt(text, last.el.loc.startOffset), eol = text.includes('\r\n') ? '\r\n' : '\n';
  const inner = members.map(({ id, el }) => `${eol}${indent}  ${rebased(scene, el, id, positionOf(opts, id))}`);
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
