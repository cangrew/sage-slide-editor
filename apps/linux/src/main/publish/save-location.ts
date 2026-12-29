// Where the export and publish Save dialogs start, and what they hand back
// (TalkWindowModel+Publish.swift chooseSaveLocation). The folder is remembered across exports in
// export.directory; the Desktop at first, else the home folder (Linux may have no Desktop).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import type { KeyValueStore } from '@sage/app-core/platform';
import { SettingKey } from '../platform/settings.ts';

export type FileType = 'pdf' | 'html' | 'folder';

export interface SaveRequest {
  title: string;
  /** The suggested file name. */
  name: string;
  type: FileType;
  message?: string;
}

/** The folder a Save dialog opens in. */
export function exportDirectory(settings: KeyValueStore, home: string, exists: (p: string) => boolean = existsSync): string {
  const saved = settings.get(SettingKey.exportDirectory);
  if (typeof saved === 'string' && saved !== '' && exists(saved)) return saved;
  const desktop = join(home, 'Desktop');
  return exists(desktop) ? desktop : home;
}

/** Remembers the folder of a chosen location for the next dialog. */
export function rememberExportDirectory(settings: KeyValueStore, chosen: string): void {
  settings.set(SettingKey.exportDirectory, dirname(chosen));
}

/** GTK's Save dialog does not add the extension the filter names: add it when it is missing. */
export function withExtension(path: string, type: FileType): string {
  if (type === 'folder') return path;
  return extname(path).toLowerCase() === `.${type}` ? path : `${path}.${type}`;
}

/** The talk's title from talk.json, '' when there is none (TalkWindowModel.talkTitle). */
export function talkTitle(root: string): string {
  try {
    const obj: unknown = JSON.parse(readFileSync(join(root, 'talk.json'), 'utf8'));
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return '';
    const title = (obj as Record<string, unknown>)['title'];
    return typeof title === 'string' ? title : '';
  } catch {
    return '';
  }
}
