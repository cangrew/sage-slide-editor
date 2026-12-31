// elements.ts: talk.element (docs/rpc.md "Build"). One element of the talk's scene files as
// written, who made it, and the talk.json build steps that name it or one of its descendants.
// JS motion is not read here (talk.cues covers it).
import { sceneElements, type LoadedTalk, type SceneElement, type TalkSpine } from '@sage/core';
import type { ElementBuild, ElementResult } from '../protocol.ts';
import { sceneFor } from '../edit.ts';

const MADE: readonly string[] = ['app', 'claude'];
const ID_IN_SELECTOR = /#([A-Za-z_][A-Za-z0-9_-]*)/g;

/** Index k and the indices of its descendants, in document order. */
function subtree(els: readonly SceneElement[], k: number): number[] {
  const inside = new Set([k]);
  els.forEach((e, i) => { if (i > k && inside.has(e.parent)) inside.add(i); });
  return [...inside];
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
  const names = (sel: string) => [...sel.matchAll(ID_IN_SELECTOR)].some((m) => ids.includes(m[1]!));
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
