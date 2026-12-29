// `.talk` document packages (port of TalkPackage.swift): a sage-talk/1 folder named
// `<name>.talk`. It stays a real folder on disk (git, Dropbox, Claude and talkc see its files),
// while the desktop shows it as one document. Plain talk folders keep working; the app offers,
// never forces, to rename one into a package.

import { existsSync, renameSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { openTalkFolder, type TalkFolder } from './talk-folder.ts';

export type TalkPackageErrorKind = 'notConvertible' | 'targetExists';

export class TalkPackageError extends Error {
  readonly kind: TalkPackageErrorKind;
  readonly path: string;
  constructor(kind: TalkPackageErrorKind, path: string) {
    super(kind === 'notConvertible'
      ? `${path} is not a plain talk folder, so it cannot be converted to a .talk package.`
      : `“${basename(path)}” already exists next to the talk folder. Rename or move it first.`);
    this.name = 'TalkPackageError';
    this.kind = kind;
    this.path = path;
  }
}

const EXT = 'talk';
const strip = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p);

export const TalkPackage = {
  pathExtension: EXT,
  /** MIME type registered by the Linux desktop entry. */
  mimeType: 'application/x-sage-talk',
  /** A theme package (theme.json, theme.css, fonts/). */
  themeExtension: 'talktheme',
  themeMimeType: 'application/x-sage-talktheme',

  isPackage(path: string): boolean {
    return extname(strip(path)).slice(1).toLowerCase() === EXT;
  },

  /** The folder name without a `.talk` extension. */
  name(path: string): string {
    const b = basename(strip(path));
    return TalkPackage.isPackage(path) ? b.slice(0, -(EXT.length + 1)) : b;
  },

  /** `path` with the `.talk` extension added unless it has it (File > New Talk). */
  packagePath(path: string): string {
    return TalkPackage.isPackage(path) ? path : `${strip(path)}.${EXT}`;
  },

  /** A plain beat-format folder, which can become a package. Legacy decks and packages cannot. */
  canConvert(t: TalkFolder): boolean {
    return t.kind === 'beatFormat' && !TalkPackage.isPackage(t.root);
  },

  /** Where converting `folder` puts it: `<name>.talk` beside it. */
  target(folder: string): string {
    const f = resolve(folder);
    return join(dirname(f), `${basename(f)}.${EXT}`);
  },

  /**
   * The git working tree containing `folder` (the nearest ancestor, or itself, with a `.git`
   * folder or file), if any: renaming the talk there shows up in git as a move.
   */
  gitRepository(folder: string): string | undefined {
    for (let dir = resolve(folder); ; dir = dirname(dir)) {
      if (existsSync(join(dir, '.git'))) return dir;
      if (dir === dirname(dir)) return undefined;
    }
  },

  /** Renames a plain beat-format talk folder to `<name>.talk` in place; returns the new path. */
  convert(folder: string): string {
    const t = openTalkFolder(folder);
    if (!TalkPackage.canConvert(t)) throw new TalkPackageError('notConvertible', t.root);
    const dest = TalkPackage.target(t.root);
    if (existsSync(dest)) throw new TalkPackageError('targetExists', dest);
    renameSync(t.root, dest);
    return dest;
  },
} as const;
