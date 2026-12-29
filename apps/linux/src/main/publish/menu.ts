// Publish, export, site staging, settings and onboarding (Phase 7).
// This feature's menu items, merged into the application menu (main/menu.ts): File > Publish… and
// File > Export, Edit > Settings…, Help > Setup Assistant… (the Mac's app menu items).
import type { AppState } from '../../shared/state.ts';
import { run, type MenuExtras, type MenuHost } from '../menu-types.ts';

export function publishMenu(host: MenuHost, s: AppState): MenuExtras {
  const p = s.publish;
  const canExport = p.canPublish && !p.exporting;
  return {
    file: [
      { label: 'Publish…', accelerator: 'CmdOrCtrl+Shift+P', enabled: p.canPublish, click: run(host, { type: 'publish.show' }) },
      {
        label: 'Export',
        enabled: canExport,
        submenu: [
          { label: 'Web Page (HTML)…', enabled: canExport, click: run(host, { type: 'export.webPage' }) },
          { label: 'PDF of Holds…', enabled: canExport, click: run(host, { type: 'export.start', kind: 'pdf' }) },
          { label: 'PNGs of Holds…', enabled: canExport, click: run(host, { type: 'export.start', kind: 'png' }) },
        ],
      },
    ],
    edit: [{ label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: run(host, { type: 'settings.open' }) }],
    help: [{ label: 'Setup Assistant…', click: run(host, { type: 'onboarding.show' }) }],
  };
}

/** The parts of the state the menu depends on (it is rebuilt when they change). */
export function publishMenuKey(s: AppState): unknown {
  return [s.publish.canPublish, s.publish.exporting];
}
