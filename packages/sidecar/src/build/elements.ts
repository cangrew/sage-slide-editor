// elements.ts: talk.element (docs/rpc.md "Build"). One element of the talk's scene files as
// written, who made it, and the talk.json build steps that name it or one of its descendants.
// JS motion is not read here (talk.cues covers it).
import { sceneElements, type LoadedTalk, type SceneElement, type TalkSpine } from '@sage/core';
import type { ElementBuild, ElementResult } from '../protocol.ts';
import { sceneFor } from '../edit.ts';

const MADE: readonly string[] = ['app', 'claude'];
// A CSS identifier (ASCII name chars, non-ASCII code points, escapes), read from just after a '#'.
const IDENT = /(?:[A-Za-z0-9_-]|[^\0-\x7f]|\\[0-9a-fA-F]{1,6}[ \t\n\r\f]?|\\[^\n\r\f0-9a-fA-F])+/uy;
const ESCAPE = /\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?|\\(.)/gsu;

/** An identifier with its CSS escapes decoded (an invalid code point becomes U+FFFD). */
function unescapeIdent(raw: string): string {
  return raw.replace(ESCAPE, (_, hex: string | undefined, ch: string | undefined) => {
    if (hex === undefined) return ch!;
    const cp = parseInt(hex, 16);
    return cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff) ? '\ufffd' : String.fromCodePoint(cp);
  });
}

/** The ids a selector names with `#id`, skipping escapes, quoted strings and attribute brackets. */
function selectorIds(sel: string): string[] {
  const out: string[] = [];
  let depth = 0;
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (c === '\\') i++;
    else if (c === '"' || c === "'") { while (++i < sel.length && sel[i] !== c) if (sel[i] === '\\') i++; }
    else if (c === '[') depth++;
    else if (c === ']') depth = Math.max(0, depth - 1);
    else if (c === '#' && depth === 0) {
      IDENT.lastIndex = i + 1;
      const m = IDENT.exec(sel);
      if (m) { out.push(unescapeIdent(m[0])); i += m[0].length; }
    }
  }
  return out;
}

/** Index k and every element that starts inside its source range (so `ids` matches `html`). */
function subtree(els: readonly SceneElement[], k: number): number[] {
  const { startOffset: start, endOffset: end } = els[k]!.loc;
  const inside = els.flatMap((e, i) => (e.loc.startOffset >= start && e.loc.startOffset < end ? [i] : []));
  return inside.sort((a, b) => els[a]!.loc.startOffset - els[b]!.loc.startOffset);
}

/** The id of the top-level element that holds els[k] ('' when it has none). */
function rootId(els: readonly SceneElement[], k: number): string {
  let i = k;
  while (els[i]!.parent >= 0) i = els[i]!.parent;
  return els[i]!.id ?? '';
}

/** Every beat of the spine with its `chapter.beat` key, the public block included. */
function beatsOf(spine: TalkSpine | null) {
  if (!spine) return [];
  const chapters = [...spine.chapters, ...(spine.public ? [{ id: spine.public.id ?? 'public', beats: spine.public.beats }] : [])];
  return chapters.flatMap((c) => c.beats.map((b) => ({ key: `${c.id}.${b.id}`, builds: b.builds ?? [] })));
}

/** The build steps whose sel names one of `ids`. */
function buildsFor(spine: TalkSpine | null, ids: readonly string[]): ElementBuild[] {
  const names = (sel: string) => selectorIds(sel).some((s) => ids.includes(s));
  return beatsOf(spine).flatMap(({ key, builds }) =>
    builds.flatMap((step, index) => (names(step.sel) ? [{ beat: key, index, step }] : [])));
}

/** talk.element: EditFailed no-element (or duplicate-element) when #id is not in exactly one scene. */
export function elementInfo(talk: LoadedTalk, id: string): ElementResult {
  const scene = sceneFor(talk, id);
  const els = sceneElements(scene.text);
  const k = els.findIndex((e) => e.id === id);
  const el = els[k]!;
  const ids = subtree(els, k).flatMap((i) => (els[i]!.id ? [els[i]!.id!] : []));
  const made = el.attrs.get('data-made') ?? null;
  return {
    scene: scene.path,
    root: rootId(els, k),
    html: scene.text.slice(el.loc.startOffset, el.loc.endOffset),
    ids,
    made: made && MADE.includes(made) ? (made as ElementResult['made']) : null,
    builds: buildsFor(talk.spine, ids),
  };
}
