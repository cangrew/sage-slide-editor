// The material preview (the Mac app's Quick Look): images and PDFs are served through
// sage-film:// from their folder (registered in FilmRoots, so the app window's <img> or iframe
// with Chromium's PDF viewer reads them), text is read here, capped.
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import type { MaterialPreview } from '../../shared/state/claude.ts';
import type { FilmRoots } from '../films/film-roots.ts';
import { looksLikeText, previewKind } from './materials-access.ts';

/** Text past this many bytes is cut (the overlay says so). */
export const MAX_TEXT_BYTES = 256 * 1024;

function readHead(path: string, bytes: number): Buffer {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const n = readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

/** Builds the preview of `path`; `register` serves its folder and returns the root id. */
export function buildPreview(path: string, roots: FilmRoots, register: (dir: string) => string): MaterialPreview {
  const name = basename(path);
  const stat = statSync(path);
  if (stat.isDirectory()) return { kind: 'none', path, name, message: 'Folders have no preview.' };
  const kind = previewKind(name);
  if (kind === 'image' || kind === 'pdf') {
    const id = register(dirname(path));
    return { kind, path, name, url: roots.url(id, name) };
  }
  const head = readHead(path, Math.min(stat.size, MAX_TEXT_BYTES));
  if (kind === 'text' || looksLikeText(head)) {
    return { kind: 'text', path, name, text: head.toString('utf8'), truncated: stat.size > MAX_TEXT_BYTES };
  }
  return { kind: 'none', path, name, message: 'This file has no preview. Use Open to view it in its application.' };
}
