// Presenting: audience and presenter windows, displays (Phase 8).
// This feature's menu items, merged into the application menu (main/menu.ts): Present, Rehearse,
// End Presentation, the display pickers and Swap Displays (SageTalkApp.swift's Play menu and
// DisplayChoiceMenus in Presentation.swift).
import type { MenuItemConstructorOptions } from 'electron';
import { placementShared } from '@sage/app-core/display-assignment';
import type { AppState } from '../../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';
import { pickerEntries, type DisplayRole } from './displays.ts';

function picker(host: MenuHost, s: AppState, role: DisplayRole): MenuItemConstructorOptions[] {
  const p = s.present;
  const choice = (role === 'audience' ? p.audienceChoice : p.presenterChoice) ?? undefined;
  return pickerEntries(p.displays, choice, role).map((e) => ({
    label: e.label, type: 'radio', checked: e.checked,
    click: run(host, { type: 'present.chooseDisplay', role, choice: e.choice }),
  }));
}

/** Audience Display, Presenter Display and Swap Displays (the Play menu and the presenter header). */
export function displayMenuItems(host: MenuHost, s: AppState): MenuItemConstructorOptions[] {
  const placement = s.present.placement;
  return [
    { label: 'Audience Display', submenu: picker(host, s, 'audience') },
    { label: 'Presenter Display', submenu: picker(host, s, 'presenter') },
    { label: 'Swap Displays', enabled: !!placement && !placementShared(placement), click: run(host, { type: 'present.swapDisplays' }) },
  ];
}

export function presentMenu(host: MenuHost, s: AppState): MenuExtras {
  const running = s.present.running;
  const canStart = s.document.holds.length > 0 && !running;
  const shared = !s.present.placement || placementShared(s.present.placement);
  return {
    play: [
      { label: 'Present', accelerator: 'CmdOrCtrl+Alt+P', enabled: canStart, click: run(host, { type: 'present.start', mode: 'present' }) },
      { label: 'Rehearse', accelerator: 'CmdOrCtrl+Alt+R', enabled: canStart, click: run(host, { type: 'present.start', mode: 'rehearse' }) },
      { label: 'End Presentation', enabled: running, click: run(host, { type: 'present.end' }) },
      { label: 'Switch Film and Notes', accelerator: 'CmdOrCtrl+Alt+`', enabled: running && shared, click: run(host, { type: 'present.toggleFront' }) },
      { type: 'separator' },
      ...displayMenuItems(host, s),
    ],
  };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function presentMenuKey(s: AppState): unknown {
  const p = s.present;
  return [p.running, s.document.holds.length > 0, p.displays, p.audienceChoice, p.presenterChoice, p.placement];
}
