// Layout tools' menu items, merged into the application menu (main/menu.ts): Format > Arrange,
// Group and Ungroup. The Arrange submenu stays empty and disabled until the arrange controller lands (D3.2b).
import type { AppState } from '../../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';
import { canGroup, canUngroup } from './group-controller.ts';

export function layoutMenu(host: MenuHost, s: AppState): MenuExtras {
  return {
    format: [
      { type: 'separator' },
      { label: 'Arrange', enabled: false, submenu: [] },
      { label: 'Group', accelerator: 'CmdOrCtrl+G', enabled: canGroup(s), click: run(host, { type: 'layout.group' }) },
      { label: 'Ungroup', accelerator: 'CmdOrCtrl+Shift+G', enabled: canUngroup(s), click: run(host, { type: 'layout.ungroup' }) },
    ],
  };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function layoutMenuKey(s: AppState): unknown {
  return [canGroup(s), canUngroup(s)];
}
