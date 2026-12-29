// Publish, export, site staging, settings and onboarding (Phase 7).
// This feature's menu items, merged into the application menu (main/menu.ts).
import type { AppState } from '../../shared/state.ts';
import type { MenuExtras, MenuHost } from '../menu-types.ts';

export function publishMenu(_host: MenuHost, _s: AppState): MenuExtras {
  return {};
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function publishMenuKey(_s: AppState): unknown {
  return null;
}
