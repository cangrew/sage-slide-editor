// Layout tools' menu items, merged into the application menu (main/menu.ts): Format > Align and
// Distribute. Each item is enabled when the canvas takes edits and enough objects are selected for it.
// The submenu has a label of its own: Format > Arrange is direct building's stacking submenu.
import type { MenuItemConstructorOptions } from 'electron';
import { isCanvasMemberIds } from '@sage/app-core/inspector-canvas';
import type { Command } from '../../shared/commands.ts';
import type { AlignEdge, AlignTarget } from '../../shared/commands/layout.ts';
import { selectedIds, type AppState } from '../../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';
import { minObjects, type LayoutCommand } from './arrange-controller.ts';

/** The Format submenu holding Align, Distribute and Match. */
export const LAYOUT_SUBMENU = 'Align and Distribute';

const EDGE_LABELS: [AlignEdge, string][] = [
  ['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom'],
];

/** How many objects an arrange item may act on now (0 while the canvas takes no edits or a member is an address). */
export function arrangeCount(s: AppState): number {
  const ids = selectedIds(s.editing);
  return s.editing.canEdit && !s.playback.playing && isCanvasMemberIds(ids) ? ids.length : 0;
}

const toCommand = (c: LayoutCommand): Command =>
  c.kind === 'align' ? { type: 'layout.align', edge: c.edge, to: c.to }
    : c.kind === 'distribute' ? { type: 'layout.distribute', axis: c.axis } : { type: 'layout.matchSize', dimension: c.dimension };

export function layoutMenu(host: MenuHost, s: AppState): MenuExtras {
  const n = arrangeCount(s);
  const item = (label: string, c: LayoutCommand): MenuItemConstructorOptions =>
    ({ label, enabled: n >= minObjects(c), click: run(host, toCommand(c)) });
  const align = (to: AlignTarget) => EDGE_LABELS.map(([edge, label]) => item(label, { kind: 'align', edge, to }));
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
  return { format: [{ type: 'separator' }, { label: LAYOUT_SUBMENU, enabled: n > 0, submenu: arrange }] };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function layoutMenuKey(s: AppState): unknown {
  return Math.min(arrangeCount(s), 3);
}
