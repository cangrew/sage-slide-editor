// Direct building's menu items, merged into the application menu (main/menu.ts): the Insert menu
// and Edit > Duplicate, and Format > Arrange. Arrow and Line join Insert with the arrow endpoint edits.
// A line is an arrow without heads (the controller asks talk.compose for head none).
import type { MenuItemConstructorOptions } from 'electron';
import { canInsert, type AppState } from '../../shared/state.ts';
import type { ArrangeDirection } from '../../shared/commands/build.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';
import { isElementId } from './controller.ts';

/** A duplicate can run now: an editable, paused canvas with an object that has an id selected, no text being edited. */
export function canDuplicate(s: AppState): boolean {
  const id = s.editing.selection?.id;
  return s.editing.canEdit && !s.playback.playing && !!id && isElementId(id) && s.editing.textEditing === null;
}

const ARRANGE_ITEMS: readonly [string, string, ArrangeDirection][] = [
  ['Bring to Front', 'CmdOrCtrl+Shift+]', 'front'],
  ['Bring Forward', 'CmdOrCtrl+]', 'forward'],
  ['Send Backward', 'CmdOrCtrl+[', 'backward'],
  ['Send to Back', 'CmdOrCtrl+Shift+[', 'back'],
];

/** Arrange can run now: an editable, paused canvas with an object selected and no text being edited. */
export function canArrange(s: AppState): boolean {
  return s.editing.canEdit && !s.playback.playing && !!s.editing.selection && s.editing.textEditing === null;
}

/** The Arrange submenu's items. */
export function arrangeMenu(host: MenuHost, s: AppState): MenuItemConstructorOptions[] {
  const enabled = canArrange(s);
  return ARRANGE_ITEMS.map(([label, accelerator, to]) => ({ label, accelerator, enabled, click: run(host, { type: 'build.arrange', to }) }));
}

export function insertMenu(host: MenuHost, s: AppState): MenuExtras {
  const enabled = canInsert(s);
  const insert: MenuItemConstructorOptions[] = [
    { label: 'Text', enabled, click: run(host, { type: 'build.insert', kind: 'text' }) },
    { label: 'Box', enabled, click: run(host, { type: 'build.insert', kind: 'box' }) },
    { label: 'Ellipse', enabled, click: run(host, { type: 'build.insert', kind: 'ellipse' }) },
    { label: 'Arrow', enabled, click: run(host, { type: 'build.insert', kind: 'arrow' }) },
    { label: 'Line', enabled, click: run(host, { type: 'build.insert', kind: 'line' }) },
    { type: 'separator' },
    // Disabled until the image insert step lands (its handler does nothing yet).
    { label: 'Image…', enabled: false, click: run(host, { type: 'build.insertImage' }) },
  ];
  const edit: MenuItemConstructorOptions[] = [
    { label: 'Duplicate', accelerator: 'CmdOrCtrl+D', enabled: canDuplicate(s), click: run(host, { type: 'build.duplicate' }) },
  ];
  return { insert, edit, format: [{ type: 'separator' }, { label: 'Arrange', submenu: arrangeMenu(host, s) }] };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function insertMenuKey(s: AppState): unknown {
  return [canInsert(s), canDuplicate(s), canArrange(s)];
}
