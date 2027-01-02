// The application menu (SageTalkApp.swift's commands). Ctrl stands in for the Mac's Command.
import { Menu, type MenuItemConstructorOptions } from 'electron';
import type { AppState } from '../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from './menu-types.ts';
import { thumbsMenu, thumbsMenuKey } from './thumbs/menu.ts';
import { claudeMenu, claudeMenuKey } from './claude/menu.ts';
import { themesMenu, themesMenuKey } from './themes/menu.ts';
import { publishMenu, publishMenuKey } from './publish/menu.ts';
import { presentMenu, presentMenuKey } from './present/menu.ts';
import { animationsMenu, animationsMenuKey } from './animations/menu.ts';
import { diagramMenu, diagramMenuKey } from './diagram/menu.ts';

export type { MenuHost } from './menu-types.ts';

const FEATURE_MENUS = [thumbsMenu, claudeMenu, themesMenu, publishMenu, presentMenu, animationsMenu, diagramMenu];
const FEATURE_KEYS = [thumbsMenuKey, claudeMenuKey, themesMenuKey, publishMenuKey, presentMenuKey, animationsMenuKey, diagramMenuKey];

function extras(host: MenuHost, s: AppState): Required<MenuExtras> {
  const all = FEATURE_MENUS.map((m) => m(host, s));
  const pick = (k: keyof MenuExtras) => all.flatMap((e) => e[k] ?? []);
  return { file: pick('file'), edit: pick('edit'), format: pick('format'), play: pick('play'), view: pick('view'), help: pick('help') };
}

export function menuTemplate(host: MenuHost, s: AppState): MenuItemConstructorOptions[] {
  const hasTalk = !!s.document.talk;
  const canConvert = hasTalk && s.document.talk?.kind === 'beatFormat' && !s.document.talk.isPackage;
  const x = extras(host, s);
  const section = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] => (items.length ? [{ type: 'separator' }, ...items] : []);
  return [
    {
      label: '&File',
      submenu: [
        { label: 'New Talk…', accelerator: 'CmdOrCtrl+N', click: run(host, { type: 'talk.newDialog' }) },
        { label: 'Open Talk…', accelerator: 'CmdOrCtrl+O', click: run(host, { type: 'talk.openDialog' }) },
        { type: 'separator' },
        { label: 'Show in File Manager', accelerator: 'CmdOrCtrl+Shift+R', enabled: hasTalk, click: run(host, { type: 'talk.reveal' }) },
        { label: 'Convert to .talk Package…', enabled: canConvert, click: run(host, { type: 'talk.convertToPackage' }) },
        ...section(x.file),
        { type: 'separator' },
        { label: 'Close Talk', accelerator: 'CmdOrCtrl+W', enabled: hasTalk, click: run(host, { type: 'talk.close' }) },
        { role: 'quit', accelerator: 'CmdOrCtrl+Q' },
      ],
    },
    {
      label: '&Edit',
      submenu: [
        // Undo routes itself: a focused text field, canvas text with the caret, else the talk's edits.
        { label: s.editing.textEditing ? 'Undo Typing' : s.editing.undoTitle, accelerator: 'CmdOrCtrl+Z', click: run(host, { type: 'edit.undo' }) },
        { label: s.editing.redoTitle, accelerator: 'CmdOrCtrl+Shift+Z', click: run(host, { type: 'edit.redo' }) },
        { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
        ...section(x.edit),
      ],
    },
    {
      label: '&Play',
      submenu: [
        // No accelerators: plain arrows and Return must stay with text fields; the window and the
        // film handle them (shell/keys.ts, the engine, canvas.js).
        { label: 'Next Hold	→', enabled: hasTalk, click: run(host, { type: 'canvas.key', name: 'ArrowRight' }) },
        { label: 'Previous Hold	←', enabled: hasTalk, click: run(host, { type: 'canvas.key', name: 'ArrowLeft' }) },
        { label: 'Play Through	Return', enabled: hasTalk, click: run(host, { type: 'canvas.key', name: 'Enter' }) },
        ...section(x.play),
      ],
    },
    ...(x.format.length ? [{ label: 'F&ormat', submenu: x.format }] : []),
    { label: '&View', submenu: [{ role: 'toggleDevTools', accelerator: 'CmdOrCtrl+Alt+I' }, { role: 'togglefullscreen' }, ...section(x.view)] },
    ...(x.help.length ? [{ label: '&Help', submenu: x.help }] : []),
  ];
}

/** Builds the menu and rebuilds it when the state changes what it enables. */
export function buildMenu(host: MenuHost): void {
  let key = '';
  const apply = (s: AppState) => {
    const next = JSON.stringify([s.document.talk?.root ?? null, s.document.talk?.isPackage ?? null,
      s.editing.undoTitle, s.editing.redoTitle, s.editing.textEditing !== null, FEATURE_KEYS.map((k) => k(s))]);
    if (next === key) return;
    key = next;
    Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(host, s)));
  };
  apply(host.store.state);
  host.store.subscribe(apply);
}
