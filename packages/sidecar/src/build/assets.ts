// assets.add (docs/rpc.md "Build"): image bytes the app read from a file the person chose,
// written once into the talk's assets/ as <slug>-<sha8>.<ext>. Nothing here reads a path
// from the request; the bytes are sniffed, sized and (for SVG) checked before any write.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkFragment, imageSize } from '@sage/core';
import { ErrorCode, RpcError, buildParamCheckers, type AssetsAddParams, type AssetsAddResult } from '../protocol.ts';
import type { Session } from '../session.ts';
import type { WriteAuthor } from '../watcher.ts';

export type AssetHost = Pick<Session, 'root' | 'kind' | 'computedEdit'>;

const ASSETS_DIR = 'assets';
const EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);
const SLUG_MAX = 40;
const SHA_CHARS = 8;
const MAX_VARIANTS = 100;

const refuse = (code: string, message: string): never => { throw new RpcError(ErrorCode.EditFailed, message, { code }); };

/** The name without its extension, lowercased, runs outside [a-z0-9-] folded to '-', at most 40 chars. */
export function assetSlug(name: string): string {
  const stem = name.replace(/\.[^.]*$/, '').toLowerCase();
  const slug = stem.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/, '');
  return slug || 'image';
}

/** Throws unsafe-asset-dir when `abs` exists as a symlink, resolves outside the talk, or is not of the kind asked. */
function guardReal(root: string, abs: string, isDir: boolean) {
  const stat = fs.lstatSync(abs, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isSymbolicLink() && stat.isDirectory() !== isDir) {
    refuse('unsafe-asset-dir', `${path.relative(root, abs)} is not a ${isDir ? 'folder' : 'file'}`);
  }
  const back = stat.isSymbolicLink() ? '..' : path.relative(root, fs.realpathSync(abs));
  if (back.startsWith('..') || path.isAbsolute(back)) {
    refuse('unsafe-asset-dir', `${path.relative(root, abs)} is a link or leaves the talk; assets are written only into the talk's own assets/`);
  }
}

function checkedImage(buf: Buffer, ext: string) {
  if (!EXTENSIONS.has(ext)) return refuse('unsupported-image', `expected a PNG, JPEG, GIF, WebP or SVG image of at most 20 MB`);
  const size = imageSize(buf, ext);
  if (!size) return refuse('unsupported-image', `the file is not a readable .${ext} image`);
  if (ext === 'svg') {
    const safe = checkFragment(buf.toString('utf8'), 'svg-file');
    if (!('ok' in safe)) refuse('unsafe-svg', `the SVG holds markup that could run code (${safe.detail})`);
  }
  return size;
}

/**
 * The first free or identical file among <slug>-<sha8>.<ext>, <slug>-<sha8>-2.<ext>, ...
 * A same-named file with other bytes (say, edited in place) is never overwritten.
 */
function pickTarget(root: string, base: string, ext: string, content: Buffer) {
  for (let n = 1; n <= MAX_VARIANTS; n++) {
    const rel = `${ASSETS_DIR}/${base}${n > 1 ? `-${n}` : ''}.${ext}`;
    const abs = path.join(root, rel);
    guardReal(root, abs, false);
    if (!fs.existsSync(abs)) return { rel, existed: false };
    if (fs.readFileSync(abs).equals(content)) return { rel, existed: true };
  }
  return refuse('asset-name-taken', `assets/ already holds ${MAX_VARIANTS} other files named ${base}.${ext}`);
}

/** Writes as `author`: 'app' over RPC, 'claude' when talk_compose copies a materials image. */
export async function addAsset(host: AssetHost, p: AssetsAddParams, author: WriteAuthor = 'app'): Promise<AssetsAddResult> {
  const problems = buildParamCheckers['assets.add'](p);
  if (problems.length) throw new RpcError(ErrorCode.InvalidParams, problems.join('; '), { problems });
  const root = host.root;
  if (!root) throw new RpcError(ErrorCode.NoTalkOpen, 'no talk is open');
  if (host.kind !== 'beatFormat') throw new RpcError(ErrorCode.UnsupportedForKind, `assets.add is not available for ${host.kind} talks`, { kind: host.kind });
  const ext = path.extname(p.name).slice(1).toLowerCase();
  const content = Buffer.from(p.data, 'base64');
  const { width, height } = checkedImage(content, ext);
  const sha = createHash('sha256').update(content).digest('hex').slice(0, SHA_CHARS);
  guardReal(root, path.join(root, ASSETS_DIR), true);
  const { rel, existed } = pickTarget(root, `${assetSlug(p.name)}-${sha}`, ext, content);
  if (!existed) await host.computedEdit('assets.add', [], () => [], [{ rel, content }], author);
  return { path: rel, width, height, existed };
}
