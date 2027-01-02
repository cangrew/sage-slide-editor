// The Layers row context menu (D6.9b). Main selects the row first (unless it is already in the
// selection), so Arrange, Group, Ungroup and Delete act on it through the selection commands;
// Lock, Rename, Hide and Ask Claude name the row's id.
import type { MenuItemConstructorOptions } from 'electron';
import type { AppState } from '../../shared/state.ts';
import { arrangeMenu, canArrange } from '../build/menu.ts';
import { run, type MenuHost } from '../menu-types.ts';
import { canGroup, canUngroup } from './group-controller.ts';

/** An edit can run now: an editable, paused canvas with no text being edited. */
const canEditRow = (s: AppState): boolean => s.editing.canEdit && !s.playback.playing && s.editing.textEditing === null;

/** The menu for the row #id, or no items when the panel has no such row. */
export function layerMenu(host: MenuHost, s: AppState, id: string): MenuItemConstructorOptions[] {
  const row = s.layers.rows.find((r) => r.id === id);
  if (!row) return [];
  const edit = canEditRow(s);
  const hidden = s.layers.hidden.includes(id);
  return [
    { label: 'Arrange', enabled: canArrange(s), submenu: arrangeMenu(host, s) },
    { type: 'separator' },
    { label: 'Group', enabled: canGroup(s), click: run(host, { type: 'layout.group' }) },
    { label: 'Ungroup', enabled: canUngroup(s), click: run(host, { type: 'layout.ungroup' }) },
    { type: 'separator' },
    { label: row.locked ? 'Unlock' : 'Lock', enabled: edit, click: run(host, { type: 'layout.lock', locked: !row.locked, ids: [id] }) },
    { label: 'Rename…', enabled: edit, click: run(host, { type: 'layers.beginRename', id }) },
    // Hiding is view only (D6.8), so it works while playing too.
    { label: hidden ? 'Show' : 'Hide', enabled: true, click: run(host, { type: 'layers.toggleHidden', id }) },
    { label: 'Delete', enabled: edit, click: run(host, { type: 'build.delete' }) },
    { type: 'separator' },
    { label: 'Ask Claude', enabled: true, click: run(host, { type: 'claude.askAbout', id }) },
  ];
}
