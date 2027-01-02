// Direct building's menu items, merged into the application menu (main/menu.ts): the Insert menu
// (its shapes arm the draw-to-place tool) and Edit > Duplicate. Arrow and Line join Insert with the
// arrow endpoint edits and insert at once.
// A line is an arrow without heads (the controller asks talk.compose for head none).
import type { MenuItemConstructorOptions } from 'electron';
import { canInsert, type AppState } from '../../shared/state.ts';
import { toolCommand, type ArmableTool } from '../../shared/commands/layout.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';
import { isElementId } from './controller.ts';

/** A duplicate can run now: an editable, paused canvas with an object that has an id selected, no text being edited. */
export function canDuplicate(s: AppState): boolean {
  const id = s.editing.selection?.id;
  return s.editing.canEdit && !s.playback.playing && !!id && isElementId(id) && s.editing.textEditing === null;
}

/**
 * An Insert item that arms a tool (checked while armed; choosing it again disarms, so the armed
 * one stays enabled). Electron flips the check before the click runs, and an arm that did nothing
 * leaves the state (and so the menu) as it was: put the mark back from the state after.
 */
export function toolItem(host: MenuHost, s: AppState, label: string, kind: ArmableTool): MenuItemConstructorOptions {
  return {
    label, type: 'checkbox', checked: s.editing.tool === kind, enabled: canInsert(s) || s.editing.tool === kind,
    click: (item) => {
      void host.dispatch(toolCommand(s.editing.tool, kind)).finally(() => { item.checked = host.store.state.editing.tool === kind; });
    },
  };
}

export function insertMenu(host: MenuHost, s: AppState): MenuExtras {
  const enabled = canInsert(s);
  const tool = (label: string, kind: ArmableTool) => toolItem(host, s, label, kind);
  const insert: MenuItemConstructorOptions[] = [
    tool('Text', 'text'), tool('Box', 'box'), tool('Ellipse', 'ellipse'),
    { label: 'Arrow', enabled, click: run(host, { type: 'build.insert', kind: 'arrow' }) },
    { label: 'Line', enabled, click: run(host, { type: 'build.insert', kind: 'line' }) },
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
