// The Materials tab's outline as a flat list of visible rows (for drawing and arrow keys). Pure.
import type { MaterialEntryView, MaterialItemView } from '../../../shared/state/claude.ts';

export type MaterialRow =
  | { kind: 'header'; key: string; entry: MaterialEntryView }
  | { kind: 'missing'; key: string; path: string }
  | { kind: 'item'; key: string; path: string; name: string; isDirectory: boolean; depth: number; note?: string; hasChildren: boolean }
  | { kind: 'more'; key: string; count: number };

/** "+N" on a folder whose listing was cut short (depth or count limit). */
const noteOf = (i: MaterialItemView): string | undefined => (i.isDirectory && i.omitted > 0 ? `+${i.omitted}` : undefined);

function itemRows(prefix: string, items: readonly MaterialItemView[], depth: number, open: ReadonlySet<string>): MaterialRow[] {
  return items.flatMap((i): MaterialRow[] => {
    const hasChildren = (i.children?.length ?? 0) > 0;
    const note = noteOf(i);
    const row: MaterialRow = {
      kind: 'item', key: `${prefix}:${i.absolutePath}`, path: i.absolutePath, name: i.name, isDirectory: i.isDirectory, depth, hasChildren,
      ...(note ? { note } : {}),
    };
    return hasChildren && open.has(i.absolutePath) ? [row, ...itemRows(prefix, i.children ?? [], depth + 1, open)] : [row];
  });
}

/** Every row the tab shows, with folders in `open` expanded. */
export function materialRows(entries: readonly MaterialEntryView[], open: ReadonlySet<string>): MaterialRow[] {
  return entries.flatMap((e): MaterialRow[] => {
    const header: MaterialRow = { kind: 'header', key: `h:${e.key}`, entry: e };
    if (!e.exists) return [header, { kind: 'missing', key: `m:${e.key}`, path: e.path }];
    if (!e.isDirectory) {
      const name = e.absolutePath.split('/').pop() ?? e.path;
      return [header, { kind: 'item', key: `f:${e.key}`, path: e.absolutePath, name, isDirectory: false, depth: 0, hasChildren: false }];
    }
    const more: MaterialRow[] = e.omitted > 0 ? [{ kind: 'more', key: `o:${e.key}`, count: e.omitted }] : [];
    return [header, ...itemRows(e.key, e.items, 0, open), ...more];
  });
}

/** Every file the preview can step through, in tab order (Swift allFiles). */
export function allFiles(entries: readonly MaterialEntryView[]): string[] {
  const walk = (items: readonly MaterialItemView[]): string[] =>
    items.flatMap((i) => (i.isDirectory ? walk(i.children ?? []) : [i.absolutePath]));
  return entries.flatMap((e) => (e.exists && !e.isDirectory ? [e.absolutePath] : walk(e.items)));
}
