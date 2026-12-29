// A talk on disk (port of TalkFolder.swift). The app opens either a sage-talk/1 folder
// (talk.json + build/index.html) or a legacy hand-written deck (index.html + talk.js),
// read-only. A sage-talk/1 folder named `X.talk` is a document package (talk-package.ts):
// still a real folder.

import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { WireHold } from './sidecar-protocol.ts';
import { TalkPackage } from './talk-package.ts';

export type TalkKind = 'beatFormat' | 'legacy';

export interface TalkFolder {
  readonly root: string;
  readonly kind: TalkKind;
}

export class TalkFolderError extends Error {
  readonly path: string;
  constructor(path: string) {
    super(`${path} is not a talk folder (expected talk.json, or index.html with talk.js).`);
    this.name = 'TalkFolderError';
    this.path = path;
  }
}

/** Reads the kind of the talk at `root` (absolute or relative); throws TalkFolderError. */
export function openTalkFolder(root: string): TalkFolder {
  const r = resolve(root);
  if (existsSync(join(r, 'talk.json'))) return { root: r, kind: 'beatFormat' };
  if (existsSync(join(r, 'index.html')) && existsSync(join(r, 'talk.js'))) return { root: r, kind: 'legacy' };
  throw new TalkFolderError(root);
}

/** The compiled film the canvas loads. */
export function filmPath(t: TalkFolder): string {
  return join(t.root, t.kind === 'beatFormat' ? 'build/index.html' : 'index.html');
}

/** URL that opens the film frozen at a time with controls hidden (engine's ?t=&capture). */
export function filmURL(t: TalkFolder, at: number, capture = true): string {
  return `${pathToFileURL(filmPath(t)).href}?t=${String(at)}${capture ? '&capture' : ''}`;
}

/** "parent/name", for window titles and menus. */
export function talkDisplayName(t: TalkFolder): string {
  return `${basename(dirname(t.root))}/${basename(t.root)}`;
}

/** The folder is a `.talk` document package. */
export const talkIsPackage = (t: TalkFolder): boolean => TalkPackage.isPackage(t.root);

/** The talk's name: the folder name without a `.talk` extension. */
export const talkName = (t: TalkFolder): string => TalkPackage.name(t.root);

/** A hold as reported by the engine (`?cplist` or the layout runtime). */
export interface Hold {
  /** 1-based, in film order. */
  index: number;
  at: number;
  label: string;
  backup: boolean;
  /** The chapter id (beat-format talks); absent for legacy decks. */
  chapter?: string;
  /** Speaker notes (the engine's `T.cps[i].notes`). */
  notes?: string;
  /** The beat ref 'chapter.beat' (beat-format talks); absent for legacy decks. */
  beat?: string;
}

/** The navigator's hold for a wire hold (Swift `WireHold.hold`). */
export function holdFromWire(w: WireHold): Hold {
  return { index: w.index, at: w.at, label: w.label, backup: w.backup, chapter: w.chapter, beat: w.beat };
}

/** Parses the engine's `?cplist` output: lines of "n time label". */
export function parseCPList(text: string): Hold[] {
  return text.split('\n').flatMap((line) => {
    const m = /^\s*(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(line);
    if (!m) return [];
    const n = Number(m[1]), t = Number(m[2]);
    if (!Number.isInteger(n) || !Number.isFinite(t)) return [];
    return [{ index: n, at: t, label: m[3] ?? '', backup: false }];
  });
}
