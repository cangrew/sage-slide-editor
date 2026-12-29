// The dialogs and desktop actions of publishing, exporting and Settings, injected into the
// controllers so tests run without Electron.
import { pathToFileURL } from 'node:url';
import { dialog, shell, type BrowserWindow } from 'electron';
import type { FileType, SaveRequest } from './save-location.ts';

export interface PublishDesktop {
  /** A Save dialog opening in `directory`; undefined when cancelled. */
  save(request: SaveRequest, directory: string): Promise<string | undefined>;
  /** A folder picker; undefined when cancelled. */
  chooseFolder(title: string, message: string, start: string | undefined): Promise<string | undefined>;
  reveal(path: string): void;
  /** Opens a file in the default browser (a file:// URL). */
  openInBrowser(path: string): Promise<void>;
  /** Opens a file with its default application. */
  open(path: string): Promise<void>;
}

const FILTERS: Record<FileType, Electron.FileFilter[]> = {
  pdf: [{ name: 'PDF document', extensions: ['pdf'] }],
  html: [{ name: 'Web page', extensions: ['html'] }],
  folder: [],
};

export function electronPublishDesktop(parent: () => BrowserWindow | undefined): PublishDesktop {
  const window = () => { const w = parent(); return w && !w.isDestroyed() ? w : undefined; };
  return {
    async save(request, directory) {
      const opts: Electron.SaveDialogOptions = {
        title: request.title,
        defaultPath: `${directory}/${request.name}`,
        filters: FILTERS[request.type],
        properties: ['createDirectory', 'showOverwriteConfirmation'],
        ...(request.message ? { message: request.message } : {}),
      };
      const w = window();
      const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
      return r.canceled || !r.filePath ? undefined : r.filePath;
    },
    async chooseFolder(title, message, start) {
      const opts: Electron.OpenDialogOptions = {
        title, message, buttonLabel: 'Choose', properties: ['openDirectory', 'createDirectory'],
        ...(start ? { defaultPath: start } : {}),
      };
      const w = window();
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
      return r.canceled ? undefined : r.filePaths[0];
    },
    reveal(path) {
      shell.showItemInFolder(path);
    },
    async openInBrowser(path) {
      await shell.openExternal(pathToFileURL(path).href);
    },
    async open(path) {
      const problem = await shell.openPath(path);
      if (problem) throw new Error(`Could not open ${path}: ${problem}`);
    },
  };
}
