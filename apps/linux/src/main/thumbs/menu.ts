// Navigator thumbnails, the inspector's spine view and the transport (Phase 5).
// This feature's menu items, merged into the application menu (main/menu.ts).
import type { AppState } from '../../shared/state.ts';
import type { MenuExtras, MenuHost } from '../menu-types.ts';

export function thumbsMenu(_host: MenuHost, _s: AppState): MenuExtras {
  return {};
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function thumbsMenuKey(_s: AppState): unknown {
  return null;
}
