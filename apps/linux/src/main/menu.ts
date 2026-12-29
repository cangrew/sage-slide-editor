// The application menu (SageTalkApp.swift's commands). Ctrl stands in for the Mac's Command.
import { Menu, type MenuItemConstructorOptions } from 'electron';
import type { Command } from '../shared/commands.ts';
import type { AppState } from '../shared/state.ts';

export interface MenuHost {
  readonly store: { state: AppState; subscribe(l: (s: AppState) => void): () => void };
  dispatch(cmd: Command): Promise<void>;
}

const run = (host: MenuHost, cmd: Command) => () => { void host.dispatch(cmd); };

export function menuTemplate(host: MenuHost, s: AppState): MenuItemConstructorOptions[] {
  const hasTalk = !!s.document.talk;
  const canConvert = hasTalk && s.document.talk?.kind === 'beatFormat' && !s.document.talk.isPackage;
  return [
    {
      label: '&File',
      submenu: [
        { label: 'New Talk…', accelerator: 'CmdOrCtrl+N', click: run(host, { type: 'talk.newDialog' }) },
        { label: 'Open Talk…', accelerator: 'CmdOrCtrl+O', click: run(host, { type: 'talk.openDialog' }) },
        { type: 'separator' },
        { label: 'Show in File Manager', accelerator: 'CmdOrCtrl+Shift+R', enabled: hasTalk, click: run(host, { type: 'talk.reveal' }) },
        { label: 'Convert to .talk Package…', enabled: canConvert, click: run(host, { type: 'talk.convertToPackage' }) },
        { type: 'separator' },
        { label: 'Close Talk', accelerator: 'CmdOrCtrl+W', enabled: hasTalk, click: run(host, { type: 'talk.close' }) },
        { role: 'quit', accelerator: 'CmdOrCtrl+Q' },
      ],
    },
    { label: '&Edit', submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: '&View', submenu: [{ role: 'toggleDevTools', accelerator: 'CmdOrCtrl+Alt+I' }, { role: 'togglefullscreen' }] },
  ];
}

/** Builds the menu and rebuilds it when the state changes what it enables. */
export function buildMenu(host: MenuHost): void {
  let key = '';
  const apply = (s: AppState) => {
    const next = JSON.stringify([s.document.talk?.root ?? null, s.document.talk?.isPackage ?? null]);
    if (next === key) return;
    key = next;
    Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(host, s)));
  };
  apply(host.store.state);
  host.store.subscribe(apply);
}
