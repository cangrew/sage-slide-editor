// Electron implementations of the dialogs and desktop actions the controllers need. Linux has no
// document packages, so a `.talk` talk is a folder: the open dialog picks folders.
import { dialog, shell, type BrowserWindow } from 'electron';
import type { Desktop } from '../talk/talk-controller.ts';

export function electronDesktop(window: () => BrowserWindow | undefined): Desktop {
  const parent = () => window();
  return {
    async chooseTalk() {
      const w = parent();
      const opts: Electron.OpenDialogOptions = {
        title: 'Open Talk',
        buttonLabel: 'Open Talk',
        message: 'Choose a .talk folder or a talk folder (talk.json, or a legacy index.html with talk.js).',
        properties: ['openDirectory'],
      };
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
      return r.canceled ? undefined : r.filePaths[0];
    },
    async chooseNewTalk() {
      const w = parent();
      const opts: Electron.SaveDialogOptions = {
        title: 'New Talk',
        buttonLabel: 'Create',
        nameFieldLabel: 'Talk name:',
        defaultPath: 'Untitled Talk.talk',
        message: 'Choose where to create the talk. Its name becomes the talk\'s title.',
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      };
      const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
      return r.canceled ? undefined : r.filePath;
    },
    async confirm(message, detail, okLabel) {
      const w = parent();
      const opts: Electron.MessageBoxOptions = { type: 'question', message, detail, buttons: [okLabel, 'Cancel'], defaultId: 0, cancelId: 1 };
      const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts);
      return r.response === 0;
    },
    reveal(path) {
      shell.showItemInFolder(path);
    },
  };
}
