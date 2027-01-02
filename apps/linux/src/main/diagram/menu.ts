// Diagram editing: this feature's menu items, merged into the application menu (main/menu.ts).
// Edit > Enter Drawing enters the selected drawing; Leave Drawing leaves the entered one; Insert
// Shape in Drawing adds a shape at the entered drawing's centre.
import { SHAPE_KINDS } from '../../shared/commands/diagram.ts';
import type { AppState } from '../../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';

export const DIAGRAM_MENU_LABELS = ['Enter Drawing', 'Leave Drawing', 'Insert Shape in Drawing'] as const;

const SHAPE_LABELS: Record<(typeof SHAPE_KINDS)[number], string> = {
  rect: 'Rectangle', roundRect: 'Rounded Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow', text: 'Text',
};

/** Which items apply: drawings are entered and left only while editing, never mid-text. */
function diagramEnablement(s: AppState): { enter: boolean; leave: boolean } {
  const e = s.editing;
  const ready = e.canEdit && !s.playback.playing && e.textEditing === null;
  return { enter: ready && e.selection !== null && e.scope === null, leave: ready && e.scope !== null };
}

export function diagramMenu(host: MenuHost, s: AppState): MenuExtras {
  const [enterLabel, leaveLabel, insertLabel] = DIAGRAM_MENU_LABELS;
  const { enter, leave } = diagramEnablement(s);
  return {
    edit: [
      { label: enterLabel, enabled: enter, click: run(host, { type: 'diagram.enterDrawing' }) },
      { label: leaveLabel, enabled: leave, click: run(host, { type: 'diagram.leaveDrawing' }) },
      {
        label: insertLabel, enabled: leave,
        submenu: SHAPE_KINDS.map((kind) => ({ label: SHAPE_LABELS[kind], click: run(host, { type: 'diagram.insertShape', kind }) })),
      },
    ],
  };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function diagramMenuKey(s: AppState): unknown {
  return diagramEnablement(s);
}
