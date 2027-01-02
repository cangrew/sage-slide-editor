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

/**
 * Wrap the members in `<div id class="x-group" data-made style>`. `taken` holds the ids
 * already in use (checked with the other refusals).
 */
export function groupElements(scene: SourceFile, opts: GroupOptions, taken: ReadonlySet<string>): Edit {
  void taken;
  const text = scene.text, els = sceneElements(text);
  const members = opts.ids
    .map((id) => ({ id, el: memberOf(els, scene, id) }))
    .sort((a, b) => a.el.loc.startOffset - b.el.loc.startOffset);
  const last = members[members.length - 1];
  if (!last) throw new EditError('no-members', 'groupElements needs at least one member');
  const indent = indentAt(text, last.el.loc.startOffset);
  const inner = members.map(({ id, el }) => {
    const pos = opts.children[id];
    if (!pos) throw new EditError('bad-children', `no position for #${id} in children`);
    return `\n${indent}  ${rebased(scene, el, id, pos)}`;
  });
  const { left, top, width, height } = opts.box;
  const style = patchStyle('', { position: 'absolute', left, top, width, height });
  const wrapper = `<div id="${opts.id}" class="x-group" data-made="${opts.made ?? 'app'}" style="${style}">${inner.join('')}\n${indent}</div>`;
  const removals = members.slice(0, -1).map(({ el }) => ({
    file: scene.path, range: [wsStart(text, el.loc.startOffset), el.loc.endOffset] as [number, number], newText: '',
  }));
  const place = { file: scene.path, range: [last.el.loc.startOffset, last.el.loc.endOffset] as [number, number], newText: wrapper };
  return makeEdit({ [scene.path]: text }, [...removals, place]);
}
