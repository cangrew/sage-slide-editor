// The app windows' bridge: the renderer reads the state, hears every new state, and sends
// commands. Nothing else of Electron or Node reaches the page.
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { IPC } from '../shared/ipc-channels.ts';
import type { Command, CommandResult } from '../shared/commands.ts';
import type { AppState } from '../shared/state.ts';

const api = {
  getState: (): Promise<AppState> => ipcRenderer.invoke(IPC.getState),
  command: (cmd: Command): Promise<CommandResult> => ipcRenderer.invoke(IPC.command, cmd),
  onState(listener: (state: AppState) => void): () => void {
    const fn = (_e: IpcRendererEvent, state: AppState) => listener(state);
    ipcRenderer.on(IPC.state, fn);
    return () => { ipcRenderer.removeListener(IPC.state, fn); };
  },
  /** The absolute path of a file dropped from the file manager. */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
};

export type SageApi = typeof api;

contextBridge.exposeInMainWorld('sage', api);
