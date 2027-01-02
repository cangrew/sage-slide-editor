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
  /** Whether its computed position is other than static. */
  positioned: boolean;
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
  positioned: boolean;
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
 * chapter, or not before it, becomes a top-level row. The snapshot is page output and a DOM
 * allows duplicate ids, so only the first object with an id is kept: the tree stays finite.
 */
export function chapterRows(objects: readonly LayerObject[], roots: readonly string[]): LayerRow[] {
  const first = new Map(objects.map((o, i) => [o.id, i] as const).reverse());
  const inChapter = objects.filter((o, i) => roots.includes(o.root) && first.get(o.id) === i);
  const index = new Map(inChapter.map((o, i) => [o.id, i]));
  const parentOf = (o: LayerObject, i: number): string | null =>
    o.parent !== null && (index.get(o.parent) ?? i) < i ? o.parent : null;
  const build = (parent: string | null, depth: number): LayerRow[] =>
    inChapter.filter((o, i) => parentOf(o, i) === parent).reverse().map((o) => toRow(o, depth, build(o.id, depth + 1)));
  return build(null, 0);
}

function toRow(o: LayerObject, depth: number, children: LayerRow[]): LayerRow {
  const row: LayerRow = {
    id: o.id, label: labelOf(o), tag: o.tag, kind: o.kind, locked: o.locked, z: o.z, positioned: o.positioned, root: o.root, depth,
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
    const joins = last !== undefined && visibleAt(row, i - 1) && (h === last[1] || h === last[1] + 1);
    return joins ? [...acc.slice(0, -1), [last[0], h]] : [...acc, [h, h]];
  }, []);
  const text = runs.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
  return runs.length === 1 && runs[0]![0] === runs[0]![1] ? `Hold ${text}` : `Holds ${text}`;
}

/**
 * The probed time index to seek to so the row shows (callers map it through `holds[i]`): `from`
 * itself when visible there, else the next visible time, else the last visible time before it;
 * undefined when it never shows. A non-finite `from` counts as time 0.
 */
export function revealHold(row: LayerRow, from: number): number | undefined {
  const start = Number.isFinite(from) ? from : 0;
  const at = row.visible.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  return at.find((i) => i >= start) ?? at.findLast((i) => i < start);
}
