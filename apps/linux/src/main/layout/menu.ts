// Layout tools' menu items, merged into the application menu (main/menu.ts): Format > Arrange.
// The submenu stays empty and disabled until the arrange controller lands (D3.2b).
import type { AppState } from '../../shared/state.ts';
import type { MenuExtras, MenuHost } from '../menu-types.ts';

export function layoutMenu(_host: MenuHost, _s: AppState): MenuExtras {
  return { format: [{ type: 'separator' }, { label: 'Arrange', enabled: false, submenu: [] }] };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function layoutMenuKey(_s: AppState): unknown {
  return null;
}
