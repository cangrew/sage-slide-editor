// Diagram editing: this feature's menu items, merged into the application menu (main/menu.ts).
// Edit > Enter Drawing enters the selected drawing; Leave Drawing leaves the entered one.
// Insert > Connector arms the connect tool, like the build toolbar's Connector button.
import { canInsert, type AppState } from '../../shared/state.ts';
import { toolItem } from '../build/menu.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';

export const DIAGRAM_MENU_LABELS = ['Enter Drawing', 'Leave Drawing'] as const;

/** Which items apply: drawings are entered and left only while editing, never mid-text. */
function diagramEnablement(s: AppState): { enter: boolean; leave: boolean } {
  const e = s.editing;
  const ready = e.canEdit && !s.playback.playing && e.textEditing === null;
  return { enter: ready && e.selection !== null && e.scope === null, leave: ready && e.scope !== null };
}

export function diagramMenu(host: MenuHost, s: AppState): MenuExtras {
  const [enterLabel, leaveLabel] = DIAGRAM_MENU_LABELS;
  const { enter, leave } = diagramEnablement(s);
  return {
    edit: [
      { label: enterLabel, enabled: enter, click: run(host, { type: 'diagram.enterDrawing' }) },
      { label: leaveLabel, enabled: leave, click: run(host, { type: 'diagram.leaveDrawing' }) },
    ],
    insert: [toolItem(host, s, 'Connector', 'connect')],
  };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function diagramMenuKey(s: AppState): unknown {
  return [diagramEnablement(s), canInsert(s), s.editing.tool === 'connect'];
}
