// The Layers row context menu (D6.9b). Main selects the row first (unless it is already in the
// selection), without seeking, so Arrange, Group, Ungroup and Delete act on it through the
// selection commands (and stay off when the row could not be selected at this hold); Lock,
// Rename, Hide and Ask Claude name the row's id.
import type { MenuItemConstructorOptions } from 'electron';
import { canGroup, canUngroup } from '../../shared/commands/layout.ts';
import { selectedIds, type AppState } from '../../shared/state.ts';
import { arrangeMenu, canArrange } from '../build/menu.ts';
import { run, type MenuHost } from '../menu-types.ts';

/** An edit can run now: an editable, paused canvas with no text being edited. */
const canEditRow = (s: AppState): boolean => s.editing.canEdit && !s.playback.playing && s.editing.textEditing === null;

/** The menu for the row #id, or no items when the panel has no such row. */
export function layerMenu(host: MenuHost, s: AppState, id: string): MenuItemConstructorOptions[] {
  const row = s.layers.rows.find((r) => r.id === id);
  if (!row) return [];
  const edit = canEditRow(s);
  const hidden = s.layers.hidden.includes(id);
  // The selection items act on the selection, so they need the row to be in it.
  const selected = selectedIds(s.editing).includes(id);
  return [
    { label: 'Arrange', enabled: selected && canArrange(s), submenu: arrangeMenu(host, s) },
    { type: 'separator' },
    { label: 'Group', enabled: selected && canGroup(s), click: run(host, { type: 'layout.group' }) },
    { label: 'Ungroup', enabled: selected && canUngroup(s), click: run(host, { type: 'layout.ungroup' }) },
    { type: 'separator' },
    { label: row.locked ? 'Unlock' : 'Lock', enabled: edit, click: run(host, { type: 'layout.lock', locked: !row.locked, ids: [id] }) },
    { label: 'Rename…', enabled: edit, click: run(host, { type: 'layers.beginRename', id }) },
    // Hiding is view only (D6.8), so it works while playing too.
    { label: hidden ? 'Show' : 'Hide', enabled: true, click: run(host, { type: 'layers.toggleHidden', id }) },
    { label: 'Delete', enabled: edit && selected, click: run(host, { type: 'build.delete' }) },
    { type: 'separator' },
    { label: 'Ask Claude', enabled: true, click: run(host, { type: 'claude.askAbout', id }) },
  ];
}

export interface LayerMenuDeps {
  selectedIds: () => string[];
  /** Selects the row without seeking, so opening the menu never moves the playhead. */
  select: (id: string) => Promise<void>;
  popup: (items: MenuItemConstructorOptions[]) => void;
}

/** Right-clicking row #id: selects it unless it is in the selection, then pops its menu. */
export async function openLayerMenu(host: MenuHost, deps: LayerMenuDeps, id: string): Promise<void> {
  if (!host.store.state.layers.rows.some((r) => r.id === id)) return;
  if (!deps.selectedIds().includes(id)) await deps.select(id);
  const items = layerMenu(host, host.store.state, id);
  if (items.length) deps.popup(items);
}

/** The rename request for #id: a fresh n, so asking again for the same row still starts one. */
export const nextRenameRequest = (s: AppState, id: string) => ({ id, n: (s.layers.renameRequest?.n ?? 0) + 1 });
