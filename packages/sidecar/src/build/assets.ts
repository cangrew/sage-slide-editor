// assets.add (docs/rpc.md "Build"): image bytes the app read from a file the person chose,
// written once into the talk's assets/ as <slug>-<sha8>.<ext>. Nothing here reads a path
// from the request; the bytes are sniffed, sized and (for SVG) checked before any write.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkFragment, imageSize } from '@sage/core';
import { ASSET_MAX_BYTES, ErrorCode, RpcError, buildParamCheckers, type AssetsAddParams, type AssetsAddResult } from '../protocol.ts';
import type { Session } from '../session.ts';

export type AssetHost = Pick<Session, 'root' | 'computedEdit'>;

const ASSETS_DIR = 'assets';
const EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);
const SLUG_MAX = 40;
const SHA_CHARS = 8;

const refuse = (code: string, message: string): never => { throw new RpcError(ErrorCode.EditFailed, message, { code }); };

/** The name without its extension, lowercased, runs outside [a-z0-9-] folded to '-', at most 40 chars. */
export function assetSlug(name: string): string {
  const stem = name.replace(/\.[^.]*$/, '').toLowerCase();
  const slug = stem.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/, '');
  return slug || 'image';
}

/** Throws unsafe-asset-dir when `abs` exists as a symlink or resolves outside the talk. */
function guardReal(root: string, abs: string) {
  const stat = fs.lstatSync(abs, { throwIfNoEntry: false });
  if (!stat) return;
  const back = stat.isSymbolicLink() ? '..' : path.relative(root, fs.realpathSync(abs));
  if (back.startsWith('..') || path.isAbsolute(back)) {
    refuse('unsafe-asset-dir', `${path.relative(root, abs)} is a link or leaves the talk; assets are written only into the talk's own assets/`);
  }
}

function checkedImage(buf: Buffer, ext: string) {
  if (!EXTENSIONS.has(ext) || buf.length > ASSET_MAX_BYTES) return refuse('unsupported-image', `expected a PNG, JPEG, GIF, WebP or SVG image of at most 20 MB`);
  const size = imageSize(buf, ext);
  if (!size) return refuse('unsupported-image', `the file is not a readable .${ext} image`);
  if (ext === 'svg') {
    const safe = checkFragment(buf.toString('utf8'), 'svg-file');
    if (!('ok' in safe)) refuse('unsafe-svg', `the SVG holds markup that could run code (${safe.detail})`);
  }
  return size;
}

export async function addAsset(host: AssetHost, p: AssetsAddParams): Promise<AssetsAddResult> {
  const problems = buildParamCheckers['assets.add'](p);
  if (problems.length) throw new RpcError(ErrorCode.InvalidParams, problems.join('; '), { problems });
  const root = host.root;
  if (!root) throw new RpcError(ErrorCode.NoTalkOpen, 'no talk is open');
  const ext = path.extname(p.name).slice(1).toLowerCase();
  const content = Buffer.from(p.data, 'base64');
  const { width, height } = checkedImage(content, ext);
  const sha = createHash('sha256').update(content).digest('hex').slice(0, SHA_CHARS);
  const rel = `${ASSETS_DIR}/${assetSlug(p.name)}-${sha}.${ext}`;
  const abs = path.join(root, rel);
  guardReal(root, path.join(root, ASSETS_DIR));
  guardReal(root, abs);
  const existed = fs.existsSync(abs) && fs.readFileSync(abs).equals(content);
  if (!existed) await host.computedEdit('assets.add', [], () => [], [{ rel, content }], 'app');
  return { path: rel, width, height, existed };
}
