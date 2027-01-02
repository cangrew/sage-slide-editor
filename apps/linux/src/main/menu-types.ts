// What feature menus contribute (see main/<feature>/menu.ts).
import type { MenuItemConstructorOptions } from 'electron';
import type { Command } from '../shared/commands.ts';
import type { AppState } from '../shared/state.ts';

export interface MenuHost {
  readonly store: { state: AppState; subscribe(l: (s: AppState) => void): () => void };
  dispatch(cmd: Command): Promise<void>;
}

/** Items a feature adds to the end of each top-level menu. */
export interface MenuExtras {
  file?: MenuItemConstructorOptions[];
  edit?: MenuItemConstructorOptions[];
  /** The Insert menu, shown only when a feature adds to it. */
  insert?: MenuItemConstructorOptions[];
  format?: MenuItemConstructorOptions[];
  play?: MenuItemConstructorOptions[];
  view?: MenuItemConstructorOptions[];
  help?: MenuItemConstructorOptions[];
}

export const run = (host: MenuHost, cmd: Command) => () => { void host.dispatch(cmd); };
