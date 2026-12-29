// Routes film preload messages to the FilmHost of the web contents that sent them. A message
// from any other sender (an app window, a page that is not a film) is dropped.
import { ipcMain, type IpcMainEvent } from 'electron';
import { FILM_CHANNEL, type FilmMessage } from '../../shared/film.ts';
import type { FilmHost } from './film-host.ts';

const KINDS = new Set(['ready', 'bc', 'canvas']);

export function isFilmMessage(v: unknown): v is FilmMessage {
  return !!v && typeof v === 'object' && KINDS.has((v as { kind?: unknown }).kind as string);
}

export class FilmRouter {
  private readonly hosts = new Map<number, FilmHost>();
  private readonly listener = (e: IpcMainEvent, msg: unknown) => {
    if (!isFilmMessage(msg)) return;
    this.hosts.get(e.sender.id)?.receive(msg);
  };

  constructor() {
    ipcMain.on(FILM_CHANNEL, this.listener);
  }

  add(host: FilmHost): void {
    this.hosts.set(host.contents.id, host);
  }

  remove(host: FilmHost): void {
    if (this.hosts.get(host.contents.id) === host) this.hosts.delete(host.contents.id);
  }

  dispose(): void {
    ipcMain.removeListener(FILM_CHANNEL, this.listener);
    this.hosts.clear();
  }
}
