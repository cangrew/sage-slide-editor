// Which talk folders films may read, and the containment check for every film request (the
// counterpart of WKWebView's allowingReadAccessTo). Pure: no Electron, so it is unit-tested.
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { FILM_SCHEME } from '../../shared/film.ts';

const ID_PATTERN = /^[a-z0-9]{1,40}$/;

/** The talk folders films may read, by host id. */
export class FilmRoots {
  private readonly roots = new Map<string, string>();
  private counter = 0;

  /** Registers a folder (its real path) and returns the id for its URLs. */
  add(root: string): string {
    const real = realpathSync(root);
    for (const [id, r] of this.roots) if (r === real) return id;
    this.counter += 1;
    const id = `t${this.counter}`;
    this.roots.set(id, real);
    return id;
  }

  get(id: string): string | undefined {
    return this.roots.get(id);
  }

  remove(id: string): void {
    this.roots.delete(id);
  }

  /** `sage-film://<id>/build/index.html?t=..`: the URL of a file inside a registered root. */
  url(id: string, file: string, query: Record<string, string | null> = {}): string {
    const root = this.roots.get(id);
    if (!root) throw new Error(`unknown film root ${id}`);
    const rel = relative(root, resolve(root, file)).split(sep).map(encodeURIComponent).join('/');
    const q = Object.entries(query).map(([k, v]) => (v === null ? encodeURIComponent(k) : `${encodeURIComponent(k)}=${encodeURIComponent(v)}`));
    return `${FILM_SCHEME}://${id}/${rel}${q.length ? `?${q.join('&')}` : ''}`;
  }
}

/**
 * The file a film URL names, or null when it is not allowed: an unknown host, or a path that
 * resolves (through `..` or a symlink) outside the talk's folder.
 */
export function resolveFilmFile(roots: FilmRoots, requestUrl: string, real: (p: string) => string = realpathSync): string | null {
  let u: URL;
  try { u = new URL(requestUrl); } catch { return null; }
  if (u.protocol !== `${FILM_SCHEME}:` || !ID_PATTERN.test(u.hostname)) return null;
  const root = roots.get(u.hostname);
  if (!root) return null;
  let path: string;
  try { path = decodeURIComponent(u.pathname); } catch { return null; }
  if (path.includes('\0')) return null;
  const candidate = resolve(root, `.${path}`);
  let target: string;
  try { target = real(candidate); } catch { return null; }
  const rel = relative(root, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null;
  return target;
}
