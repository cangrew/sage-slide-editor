// Diagram editing: this feature's menu items, merged into the application menu (main/menu.ts).
// Edit > Enter Drawing enters the selected drawing; Leave Drawing leaves the entered one; Edit Points
// puts the selected path, polyline or polygon in node mode.
import type { AppState } from '../../shared/state.ts';
import { POINT_KINDS } from '../../shared/commands/diagram.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';

export const DIAGRAM_MENU_LABELS = ['Enter Drawing', 'Leave Drawing', 'Edit Points'] as const;

/** Which items apply: drawings are entered and left only while editing, never mid-text. */
function diagramEnablement(s: AppState): { enter: boolean; leave: boolean; points: boolean } {
  const e = s.editing;
  const ready = e.canEdit && !s.playback.playing && e.textEditing === null;
  const points = ready && e.nodes === null && POINT_KINDS.has(e.selection?.svg?.kind ?? '');
  return { enter: ready && e.selection !== null && e.scope === null, leave: ready && e.scope !== null, points };
}

export function diagramMenu(host: MenuHost, s: AppState): MenuExtras {
  const [enterLabel, leaveLabel, pointsLabel] = DIAGRAM_MENU_LABELS;
  const { enter, leave, points } = diagramEnablement(s);
  return {
    edit: [
      { label: enterLabel, enabled: enter, click: run(host, { type: 'diagram.enterDrawing' }) },
      { label: leaveLabel, enabled: leave, click: run(host, { type: 'diagram.leaveDrawing' }) },
      { label: pointsLabel, enabled: points, click: run(host, { type: 'diagram.editPoints' }) },
    ],
  };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function diagramMenuKey(s: AppState): unknown {
  return diagramEnablement(s);
}
