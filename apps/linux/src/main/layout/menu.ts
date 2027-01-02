// Layout tools' menu items, merged into the application menu (main/menu.ts): Format > Align and
// Distribute, Group and Ungroup. Each item is enabled when the canvas takes edits and enough objects are selected for it.
// The submenu has a label of its own: Format > Arrange is direct building's stacking submenu.
import type { MenuItemConstructorOptions } from 'electron';
import {
  ALIGN_EDGES, ALIGN_EDGE_LABELS, arrangeCount, layoutCommand, minObjects, type AlignTarget, type LayoutCommand,
} from '../../shared/commands/layout.ts';
import type { AppState } from '../../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';
import { canGroup, canUngroup } from './group-controller.ts';

/** The Format submenu holding Align, Distribute and Match. */
export const LAYOUT_SUBMENU = 'Align and Distribute';

export function layoutMenu(host: MenuHost, s: AppState): MenuExtras {
  const n = arrangeCount(s);
  const item = (label: string, c: LayoutCommand): MenuItemConstructorOptions =>
    ({ label, enabled: n >= minObjects(c), click: run(host, layoutCommand(c)) });
  const align = (to: AlignTarget) => ALIGN_EDGES.map((edge) => item(ALIGN_EDGE_LABELS[edge], { kind: 'align', edge, to }));
  const arrange: MenuItemConstructorOptions[] = [
    { label: 'Align', submenu: align('selection') },
    { label: 'Align to Slide', submenu: align('slide') },
    { type: 'separator' },
    item('Distribute Horizontally', { kind: 'distribute', axis: 'horizontal' }),
    item('Distribute Vertically', { kind: 'distribute', axis: 'vertical' }),
    { type: 'separator' },
    item('Match Width', { kind: 'match', dimension: 'width' }),
    item('Match Height', { kind: 'match', dimension: 'height' }),
    item('Match Size', { kind: 'match', dimension: 'size' }),
  ];
  return {
    format: [
      { type: 'separator' },
      { label: LAYOUT_SUBMENU, enabled: n > 0, submenu: arrange },
      { label: 'Group', accelerator: 'CmdOrCtrl+G', enabled: canGroup(s), click: run(host, { type: 'layout.group' }) },
      { label: 'Ungroup', accelerator: 'CmdOrCtrl+Shift+G', enabled: canUngroup(s), click: run(host, { type: 'layout.ungroup' }) },
    ],
  };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function layoutMenuKey(s: AppState): unknown {
  return [Math.min(arrangeCount(s), 3), canGroup(s), canUngroup(s)];
}
