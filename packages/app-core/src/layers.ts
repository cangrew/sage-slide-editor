// The Layers panel's pure model: a chapter's objects as a tree, built from the canvas layers
// probe (canvas.js layers(times)). The snapshot is page output, so main validates it first.

/** Who made an element (its data-made value); absent for hand-written markup. */
export type LayerMade = 'app' | 'claude';

/** One object of the layers probe snapshot, in document order. */
export interface LayerObject {
  id: string;
  /** The nearest ancestor with an id, or null for a scene or layers root. */
  parent: string | null;
  tag: string;
  kind: string;
  /** The data-name value, or empty. */
  name: string;
  /** The element's text, capped by the probe. */
  snippet: string;
  made?: LayerMade;
  locked: boolean;
  z: number;
  /** The id of the scene or layers root the object sits under. */
  root: string;
  /** One '1' or '0' per probed time: visible at that time or not. */
  bits: string;
}

/** One row of the Layers tree. */
export interface LayerRow {
  id: string;
  label: string;
  tag: string;
  kind: string;
  made?: LayerMade;
  locked: boolean;
  z: number;
  root: string;
  depth: number;
  /** Visibility at each probed time. */
  visible: readonly boolean[];
  /** Children, topmost first. */
  children: readonly LayerRow[];
}

/** The row label: data-name, then the snippet, then the id. */
export function labelOf(o: LayerObject): string {
  return o.name.trim() || o.snippet.trim() || o.id;
}

/**
 * The tree of the objects under `roots` (a chapter's scene roots), every level in reverse
 * document order so the topmost object comes first. An object whose parent is not in the
 * chapter becomes a top-level row.
 */
export function chapterRows(objects: readonly LayerObject[], roots: readonly string[]): LayerRow[] {
  const inChapter = objects.filter((o) => roots.includes(o.root));
  const ids = new Set(inChapter.map((o) => o.id));
  const parentOf = (o: LayerObject): string | null => (o.parent !== null && ids.has(o.parent) ? o.parent : null);
  const build = (parent: string | null, depth: number): LayerRow[] =>
    inChapter.filter((o) => parentOf(o) === parent).reverse().map((o) => toRow(o, depth, build(o.id, depth + 1)));
  return build(null, 0);
}

function toRow(o: LayerObject, depth: number, children: LayerRow[]): LayerRow {
  const row: LayerRow = {
    id: o.id, label: labelOf(o), tag: o.tag, kind: o.kind, locked: o.locked, z: o.z, root: o.root, depth,
    visible: [...o.bits].map((b) => b === '1'), children,
  };
  return o.made === undefined ? row : { ...row, made: o.made };
}

/** Whether the row is visible at probed time `i`; false outside the probe. */
export function visibleAt(row: LayerRow, i: number): boolean {
  return row.visible[i] ?? false;
}

/**
 * Where the row shows, in hold numbers: `holds[i]` is the hold probed at time `i`.
 * 'Always', 'Hidden', or runs such as 'Holds 2-4, 6'.
 */
export function rangeText(row: LayerRow, holds: readonly number[]): string {
  const shown = holds.filter((_, i) => visibleAt(row, i));
  if (shown.length === 0) return 'Hidden';
  if (shown.length === holds.length) return 'Always';
  const runs = holds.reduce<(readonly [number, number])[]>((acc, h, i) => {
    if (!visibleAt(row, i)) return acc;
    const last = acc.at(-1);
    return last !== undefined && visibleAt(row, i - 1) ? [...acc.slice(0, -1), [last[0], h]] : [...acc, [h, h]];
  }, []);
  const text = runs.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
  return shown.length === 1 ? `Hold ${text}` : `Holds ${text}`;
}

/**
 * The probed time to seek to so the row shows: `from` itself when visible there, else the next
 * visible time, else the last visible time before it; undefined when it never shows.
 */
export function revealHold(row: LayerRow, from: number): number | undefined {
  const at = row.visible.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  return at.find((i) => i >= from) ?? at.findLast((i) => i < from);
}
