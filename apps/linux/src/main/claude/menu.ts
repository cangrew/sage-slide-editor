// The Claude pane and the Materials tab (Phase 6).
// This feature's menu items, merged into the application menu (main/menu.ts).
import type { AppState } from '../../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';

export function claudeMenu(host: MenuHost, s: AppState): MenuExtras {
  return {
    // A bare claude.askAbout asks about the selection (claude-controller.ts askAbout).
    edit: [{ label: 'Ask Claude about Selection', enabled: s.editing.selection !== null, click: run(host, { type: 'claude.askAbout' }) }],
  };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function claudeMenuKey(s: AppState): unknown {
  return s.editing.selection !== null;
}
