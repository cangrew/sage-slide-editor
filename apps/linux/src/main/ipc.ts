// The renderer's only way in: one validated `command` channel and a state read. Commands from
// any frame other than the app's own windows (a film, a material preview) are refused.
import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { IPC } from '../shared/ipc-channels.ts';
import { runCommand, type CommandHandler } from './command-runner.ts';
import type { AppState } from '../shared/state.ts';
import type { Store } from './state/store.ts';

export interface IpcOptions {
  store: Store<AppState>;
  handle: CommandHandler;
  /** True for the web contents allowed to send commands (the app's own windows). */
  trusted: (sender: WebContents) => boolean;
  log: (text: string) => void;
}

export function registerIpc(opts: IpcOptions): () => void {
  const guard = (e: IpcMainInvokeEvent) => {
    if (!opts.trusted(e.sender)) throw new Error('refused: not an app window');
  };
  ipcMain.handle(IPC.getState, (e) => { guard(e); return opts.store.state; });
  ipcMain.handle(IPC.command, (e, raw: unknown) => { guard(e); return runCommand(raw, opts.handle, opts.log); });
  return () => {
    ipcMain.removeHandler(IPC.getState);
    ipcMain.removeHandler(IPC.command);
  };
}

/** Pushes every new state to the given windows. */
export function broadcastState(store: Store<AppState>, targets: () => WebContents[]): () => void {
  return store.subscribe((state) => {
    for (const wc of targets()) if (!wc.isDestroyed()) wc.send(IPC.state, state);
  });
}
