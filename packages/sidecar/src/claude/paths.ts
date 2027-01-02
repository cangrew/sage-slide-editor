// paths.ts — small path helpers shared by the Claude bridge modules.
import fs from 'node:fs';
import path from 'node:path';

/** True when `p` is `root` or inside it (both absolute; no symlink resolution). */
export function within(p: string, root: string): boolean {
  const a = path.resolve(p), r = path.resolve(root);
  return a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

const MAX_LINKS = 40;

/** `p` with every symlink resolved, a dangling one included; a missing tail is kept as written. */
export function realish(p: string, depth = 0): string {
  const abs = path.resolve(p);
  try { return fs.realpathSync(abs); } catch { /* missing, or a dangling link */ }
  const dir = path.dirname(abs);
  if (dir === abs || depth > MAX_LINKS) return abs;
  let link: string | null = null;
  try { link = fs.readlinkSync(abs); } catch { /* not a link */ }
  return link === null ? path.join(realish(dir, depth + 1), path.basename(abs)) : realish(path.resolve(dir, link), depth + 1);
}

/** True when `p` lies inside one of `roots`, symlinks resolved on both sides. */
export const realWithin = (p: string, roots: readonly string[]): boolean => roots.some((r) => within(realish(p), realish(r)));

/** Talk-relative POSIX path of an absolute path inside `root`, or null. */
export function relInside(root: string, p: string): string | null {
  if (!within(p, root)) return null;
  return path.relative(path.resolve(root), path.resolve(p)).split(path.sep).join('/');
}

/** Resolves a tool's path argument against the talk folder (tools may pass relative paths). */
export function absFrom(root: string, p: string): string {
  return path.isAbsolute(p) ? path.resolve(p) : path.resolve(root, p);
}

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}
