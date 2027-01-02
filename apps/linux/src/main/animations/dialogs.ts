// Electron dialogs for the preset library (B6.9): the Open dialog for an import and the Save
// dialog for an export, both filtered to .sagepreset.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { dialog, type BrowserWindow } from 'electron';
import type { PresetDialogs } from './library-controller.ts';

const filters = [{ name: 'SAGE presets', extensions: ['sagepreset'] }];

export function electronPresetDialogs(parent: () => BrowserWindow | null | undefined): PresetDialogs {
  return {
    async chooseImport() {
      const opts: Electron.OpenDialogOptions = { title: 'Import Preset', buttonLabel: 'Import', filters, properties: ['openFile'] };
      const w = parent();
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
      return r.canceled ? undefined : r.filePaths[0];
    },
    async chooseExport(filename) {
      const opts: Electron.SaveDialogOptions = {
        title: 'Export Preset', buttonLabel: 'Export', filters, defaultPath: join(homedir(), filename),
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      };
      const w = parent();
      const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
      return r.canceled ? undefined : r.filePath;
    },
  };
}
