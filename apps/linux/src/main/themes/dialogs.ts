// Electron dialogs for the Themes window (NSOpenPanel / NSSavePanel / the delete confirmation in
// ThemesView.swift). On Linux a .talktheme is a plain folder, so imports pick folders.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { dialog, shell, type BrowserWindow } from 'electron';
import type { ThemeDialogs } from './themes-controller.ts';

export function electronThemeDialogs(parent: () => BrowserWindow | undefined): ThemeDialogs {
  return {
    async chooseImports() {
      const opts: Electron.OpenDialogOptions = {
        title: 'Import Themes',
        buttonLabel: 'Import',
        message: 'Choose SAGE themes (.talktheme) to add to your library.',
        properties: ['openDirectory', 'multiSelections'],
      };
      const w = parent();
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
      return r.canceled ? [] : r.filePaths;
    },
    async chooseExport(name) {
      const opts: Electron.SaveDialogOptions = {
        title: 'Export Theme',
        buttonLabel: 'Export',
        defaultPath: join(homedir(), `${name}.talktheme`),
        message: `Save “${name}” as a theme file to share.`,
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      };
      const w = parent();
      const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
      return r.canceled ? undefined : r.filePath;
    },
    async confirmDelete(name) {
      const opts: Electron.MessageBoxOptions = {
        type: 'warning',
        message: `Delete “${name}”?`,
        detail: 'Talks that use it keep their look; only the library entry goes.',
        buttons: ['Move to Trash', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      };
      const w = parent();
      const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts);
      return r.response === 0;
    },
    reveal(path) {
      shell.showItemInFolder(path);
    },
  };
}
