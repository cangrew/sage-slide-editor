// The Animation pane and the preset catalog (Direct Building B6).
// This feature's menu items, merged into the application menu (main/menu.ts).
import type { AppState } from '../../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';

export function animationsMenu(host: MenuHost, s: AppState): MenuExtras {
  return {
    format: [
      { label: 'Add Animation...', accelerator: 'CmdOrCtrl+Shift+A', enabled: !!s.document.talk, toolTip: 'Pick a preset for the selected element', click: run(host, { type: 'animations.show', gallery: true }) },
      { label: 'Animation Painter', enabled: !!s.document.talk && s.editing.canEdit && !!s.editing.selection, toolTip: "Copy the selected element's animations to the next selection", click: run(host, { type: 'anim.paintArm' }) },
    ],
    view: [
      { label: 'Show Animations', accelerator: 'CmdOrCtrl+Alt+A', enabled: !!s.document.talk, toolTip: 'Build steps and the preset gallery', click: run(host, { type: 'animations.show' }) },
    ],
  };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function animationsMenuKey(s: AppState): unknown {
  return [!!s.document.talk, s.editing.canEdit, !!s.editing.selection];
}
