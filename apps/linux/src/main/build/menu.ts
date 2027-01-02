// Direct building's menu items, merged into the application menu (main/menu.ts): the Insert menu
// (its shapes arm the draw-to-place tool) and Edit > Duplicate.
// Arrow and Line join it with the arrow endpoint edits.
import type { MenuItemConstructorOptions } from 'electron';
import { canInsert, type AppState } from '../../shared/state.ts';
import type { CanvasToolKind } from '@sage/app-core/inspector-canvas';
import { toolCommand } from '../../shared/commands/layout.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';
import { isElementId } from './controller.ts';

/** A duplicate can run now: an editable, paused canvas with an object that has an id selected, no text being edited. */
export function canDuplicate(s: AppState): boolean {
  const id = s.editing.selection?.id;
  return s.editing.canEdit && !s.playback.playing && !!id && isElementId(id) && s.editing.textEditing === null;
}

export function insertMenu(host: MenuHost, s: AppState): MenuExtras {
  const enabled = canInsert(s);
  // Each shape arms its draw-to-place tool (checked while armed; choosing it again disarms).
  const tool = (label: string, kind: CanvasToolKind): MenuItemConstructorOptions => ({
    label, type: 'checkbox', checked: s.editing.tool === kind, enabled, click: run(host, toolCommand(s.editing.tool, kind)),
  });
  const insert: MenuItemConstructorOptions[] = [
    tool('Text', 'text'), tool('Box', 'box'), tool('Ellipse', 'ellipse'),
    { type: 'separator' },
    // Disabled until the image insert step lands (its handler does nothing yet).
    { label: 'Image…', enabled: false, click: run(host, { type: 'build.insertImage' }) },
  ];
  const edit: MenuItemConstructorOptions[] = [
    { label: 'Duplicate', accelerator: 'CmdOrCtrl+D', enabled: canDuplicate(s), click: run(host, { type: 'build.duplicate' }) },
  ];
  return { insert, edit };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function insertMenuKey(s: AppState): unknown {
  return [canInsert(s), canDuplicate(s), s.editing.tool];
}
