// Direct building's menu items, merged into the application menu (main/menu.ts): the Insert menu.
// Arrow and Line join it with the arrow endpoint edits.
import type { MenuItemConstructorOptions } from 'electron';
import type { AppState } from '../../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';
import { selectedBeat } from './controller.ts';

/** An insert can run now: an editable, paused canvas at a hold with a beat. */
export function canInsert(s: AppState): boolean {
  return s.editing.canEdit && !s.playback.playing && !!selectedBeat(s);
}

export function insertMenu(host: MenuHost, s: AppState): MenuExtras {
  const enabled = canInsert(s);
  const insert: MenuItemConstructorOptions[] = [
    { label: 'Text', enabled, click: run(host, { type: 'build.insert', kind: 'text' }) },
    { label: 'Box', enabled, click: run(host, { type: 'build.insert', kind: 'box' }) },
    { label: 'Ellipse', enabled, click: run(host, { type: 'build.insert', kind: 'ellipse' }) },
    { type: 'separator' },
    // Disabled until the image insert step lands (its handler does nothing yet).
    { label: 'Image…', enabled: false, click: run(host, { type: 'build.insertImage' }) },
  ];
  return { insert };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function insertMenuKey(s: AppState): unknown {
  return canInsert(s);
}
