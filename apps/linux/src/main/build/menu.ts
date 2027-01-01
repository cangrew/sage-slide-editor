// Direct building's menu items, merged into the application menu (main/menu.ts): the Insert menu.
// Arrow and Line join it with the arrow endpoint edits.
import type { MenuItemConstructorOptions } from 'electron';
import { canInsert, type AppState } from '../../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';

export { canInsert };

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
