// Diagram editing: this feature's menu items, merged into the application menu (main/menu.ts).
// Edit > Enter Drawing and Leave Drawing stay disabled until drawings are enabled (C1.6b).
import type { AppState } from '../../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';

export const DIAGRAM_MENU_LABELS = ['Enter Drawing', 'Leave Drawing'] as const;

export function diagramMenu(host: MenuHost, _s: AppState): MenuExtras {
  const [enter, leave] = DIAGRAM_MENU_LABELS;
  return {
    edit: [
      { label: enter, enabled: false, click: run(host, { type: 'diagram.enterDrawing' }) },
      { label: leave, enabled: false, click: run(host, { type: 'diagram.leaveDrawing' }) },
    ],
  };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function diagramMenuKey(_s: AppState): unknown {
  return null;
}
