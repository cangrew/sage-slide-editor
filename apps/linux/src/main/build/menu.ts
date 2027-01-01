// Direct building's menu items, merged into the application menu (main/menu.ts): the Insert menu
// and Edit > Duplicate.
// A line is an arrow without heads (the controller asks talk.compose for head none).
import type { MenuItemConstructorOptions } from 'electron';
import { canInsert, type AppState } from '../../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';
import { isElementId } from './controller.ts';

/** A duplicate can run now: an editable, paused canvas with an object that has an id selected, no text being edited. */
export function canDuplicate(s: AppState): boolean {
  const id = s.editing.selection?.id;
  return s.editing.canEdit && !s.playback.playing && !!id && isElementId(id) && s.editing.textEditing === null;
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
  return { insert, edit };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function insertMenuKey(s: AppState): unknown {
  return [canInsert(s), canDuplicate(s)];
}
