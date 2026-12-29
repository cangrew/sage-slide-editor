// The film channel: what the film preload sends to the main process.

export const FILM_CHANNEL = 'sage:film';

/** The custom scheme films are served from: sage-film://<talk id>/build/index.html. */
export const FILM_SCHEME = 'sage-film';

export interface FilmReadyHold { at: number; label: string; backup: boolean; notes: string; id: string }
export interface FilmReadyChapter { id: string; label: string; at: number; dark: boolean }

export type FilmMessage =
  | { kind: 'ready'; t: number; duration: number; holds: FilmReadyHold[]; chapters: FilmReadyChapter[] }
  | { kind: 'bc'; name: string; data: unknown }
  | ({ kind: 'canvas'; type: string } & Record<string, unknown>);
