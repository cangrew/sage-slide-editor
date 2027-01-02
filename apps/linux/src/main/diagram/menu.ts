// Diagram editing: this feature's menu items, merged into the application menu (main/menu.ts).
// Edit > Enter Drawing enters the selected drawing; Leave Drawing leaves the entered one.
// Format > Convert to Connector (also in the element context menu) converts the selected free arrow.
import type { AppState } from '../../shared/state.ts';
import type { ContextItemsProvider } from '../build/context-menu.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';

export const DIAGRAM_MENU_LABELS = ['Enter Drawing', 'Leave Drawing'] as const;
export const CONVERT_LABEL = 'Convert to Connector';

/** The selected object is a free arrow (core's x-arrow) that Convert to Connector can take. */
export function isArrowSelected(s: AppState): boolean {
  return (s.editing.selection?.cls ?? '').split(/\s+/).includes('x-arrow');
}

/** Which items apply: drawings are entered and left only while editing, never mid-text. */
function diagramEnablement(s: AppState): { enter: boolean; leave: boolean; convert: boolean } {
  const e = s.editing;
  const ready = e.canEdit && !s.playback.playing && e.textEditing === null;
  return { enter: ready && e.selection !== null && e.scope === null, leave: ready && e.scope !== null, convert: ready && isArrowSelected(s) };
}

export function diagramMenu(host: MenuHost, s: AppState): MenuExtras {
  const [enterLabel, leaveLabel] = DIAGRAM_MENU_LABELS;
  const { enter, leave, convert } = diagramEnablement(s);
  const id = s.editing.selection?.id ?? '';
  return {
    edit: [
      { label: enterLabel, enabled: enter, click: run(host, { type: 'diagram.enterDrawing' }) },
      { label: leaveLabel, enabled: leave, click: run(host, { type: 'diagram.leaveDrawing' }) },
    ],
    format: [{ label: CONVERT_LABEL, enabled: convert, click: run(host, { type: 'diagram.convertArrow', id }) }],
  };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function diagramMenuKey(s: AppState): unknown {
  return [diagramEnablement(s), s.editing.selection?.id];
}

/** The element context menu's Convert to Connector, for a selected free arrow only. */
export const convertContextItems: ContextItemsProvider = ({ selection, state }) =>
  selection && isArrowSelected(state) ? [{ label: CONVERT_LABEL, command: { type: 'diagram.convertArrow', id: selection.id }, enabled: diagramEnablement(state).convert }] : [];
