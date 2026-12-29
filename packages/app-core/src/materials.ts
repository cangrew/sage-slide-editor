// The Materials sidebar's model (PLAN 7; port of Materials.swift): the folders and files talk.json
// declares under "materials" (paths relative to the talk), each listed a few levels deep. The
// view adds preview and dragging a file into the chat.

import { readFileSync, readdirSync, statSync, type Stats } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { isObject } from './json.ts';

export interface MaterialItem {
  readonly absolutePath: string;
  readonly name: string;
  readonly isDirectory: boolean;
  /** undefined for files; the folder's listing (possibly cut short) otherwise. */
  readonly children?: readonly MaterialItem[];
  /** Entries left out of this folder's listing (depth or count limit). */
  readonly omitted: number;
}

export interface MaterialEntry {
  /** The key in talk.json ("paper", "pdf", "package"). */
  readonly key: string;
  /** The path as written in talk.json. */
  readonly path: string;
  readonly absolutePath: string;
  readonly exists: boolean;
  readonly isDirectory: boolean;
  /** A folder's contents; empty for a file or a missing path. */
  readonly items: readonly MaterialItem[];
  readonly omitted: number;
}

export interface MaterialLimits {
  readonly depth: number;
  readonly perFolder: number;
}

export const DEFAULT_LIMITS: MaterialLimits = { depth: 3, perFolder: 200 };

/** Folders not worth listing (generated, vendored, version control). */
export const SKIPPED: ReadonlySet<string> = new Set(['node_modules', '.git', '.svn', 'build', '.sage', '__pycache__', '.venv', 'DerivedData']);

/** The item's identity in an outline. */
export const materialId = (item: MaterialItem): string => item.absolutePath;

/** Children for an outline: undefined for files and for folders listed empty (or cut by depth). */
export function outlineChildren(item: MaterialItem): readonly MaterialItem[] | undefined {
  return item.children && item.children.length > 0 ? item.children : undefined;
}

/** talk.json's `materials` (empty when absent or unreadable), in key order. */
export function declaredMaterials(talkRoot: string): { key: string; path: string }[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(talkRoot, 'talk.json'), 'utf8'));
  } catch {
    return []; // No talk.json, or not JSON: the sidebar simply has no materials.
  }
  const materials = isObject(parsed) ? parsed.materials : undefined;
  if (!isObject(materials)) return [];
  return Object.entries(materials)
    .flatMap(([key, path]) => (typeof path === 'string' ? [{ key, path }] : []))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

const statOrUndefined = (path: string): Stats | undefined => {
  try {
    return statSync(path);
  } catch {
    return undefined; // A dangling link or a file that vanished: not listed.
  }
};

/** Every declared entry, resolved against the talk and listed. */
export function loadMaterials(talkRoot: string, limits: MaterialLimits = DEFAULT_LIMITS): MaterialEntry[] {
  return declaredMaterials(talkRoot).map(({ key, path }) => {
    const absolutePath = resolve(talkRoot, path);
    const stat = statOrUndefined(absolutePath);
    const isDirectory = stat?.isDirectory() ?? false;
    const { items, omitted } = isDirectory ? listFolder(absolutePath, limits.depth, limits) : { items: [], omitted: 0 };
    return { key, path, absolutePath, exists: stat !== undefined, isDirectory, items, omitted };
  });
}

const byName = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

const visibleNames = (dir: string): string[] | undefined => {
  try {
    return readdirSync(dir).filter((n) => !n.startsWith('.'));
  } catch {
    return undefined;
  }
};

/** A folder's visible entries, folders first, then by name (file manager order), `depth` levels deep. */
export function listFolder(dir: string, depth: number, limits: MaterialLimits = DEFAULT_LIMITS): { items: MaterialItem[]; omitted: number } {
  const names = visibleNames(dir);
  if (!names) return { items: [], omitted: 0 };
  const rows = names
    .filter((n) => !SKIPPED.has(n))
    .flatMap((name) => {
      const absolutePath = join(dir, name);
      const stat = statOrUndefined(absolutePath);
      return stat ? [{ name, absolutePath, isDirectory: stat.isDirectory() }] : [];
    })
    .sort((a, b) => (a.isDirectory !== b.isDirectory ? (a.isDirectory ? -1 : 1) : byName(a.name, b.name)));
  const kept = rows.slice(0, limits.perFolder);
  const items = kept.map((r): MaterialItem => {
    if (!r.isDirectory) return { absolutePath: r.absolutePath, name: r.name, isDirectory: false, omitted: 0 };
    if (depth <= 1) {
      return { absolutePath: r.absolutePath, name: r.name, isDirectory: true, children: [], omitted: visibleNames(r.absolutePath)?.length ?? 0 };
    }
    const kids = listFolder(r.absolutePath, depth - 1, limits);
    return { absolutePath: r.absolutePath, name: r.name, isDirectory: true, children: kids.items, omitted: kids.omitted };
  });
  return { items, omitted: rows.length - kept.length };
}

/** "/" then each folder: the path's components, the root first. */
const components = (path: string): string[] => [sep, ...resolve(path).split(sep).filter((c) => c !== '')];

/**
 * How a file is named in a message to Claude: relative to the talk when that is shorter to read
 * (inside it, or a sibling such as ../paper/main.tex), else absolute.
 */
export function attachmentPath(file: string, talkRoot: string): string {
  const a = components(file);
  const r = components(talkRoot);
  let i = 0;
  while (i < a.length && i < r.length && a[i] === r[i]) i += 1;
  const ups = r.length - i;
  // Sharing only "/" or a couple of top folders: an absolute path reads better.
  if (i <= 1 || ups > 3) return resolve(file);
  const rel = [...Array<string>(ups).fill('..'), ...a.slice(i)];
  return rel.length === 0 ? '.' : rel.join('/');
}
