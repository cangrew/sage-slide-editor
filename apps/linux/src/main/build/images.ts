// Images for Insert Image and Replace Image: the open dialog, the checks main makes before it
// reads a file (its type and the 20 MB cap assets.add also keeps), and the Replace edit.
import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { dialog, type BrowserWindow } from 'electron';
import type { AssetsAddParams, AssetsAddResult } from '@sage/app-core/build-protocol';
import { styleArgsPx, type EditOp } from '@sage/app-core/edit-protocol';

/** The sidecar's cap on one image (assets.add refuses larger ones too). */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
/** The types assets.add takes. */
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] as const;

/** The file side: a dialog, and a size read apart from the bytes so a huge file is never read. */
export interface ImageFiles {
  /** The chosen file's path, or undefined when the dialog is cancelled. */
  choose(title: string): Promise<string | undefined>;
  size(path: string): Promise<number>;
  read(path: string): Promise<Uint8Array>;
}

/** An image now in the talk's assets/: its src and natural size. */
export interface AddedImage {
  src: string;
  natural: { w: number; h: number };
}

/** Asks for an image, checks it, and adds its bytes with assets.add (undefined when cancelled). */
export async function chooseImage(
  files: ImageFiles, add: (p: AssetsAddParams) => Promise<AssetsAddResult>, title: string,
): Promise<AddedImage | undefined> {
  const file = await files.choose(title);
  if (!file) return undefined;
  const name = basename(file);
  const ext = extname(name).slice(1).toLowerCase();
  if (!(IMAGE_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new Error(`unsupported-image: ${name} is not a PNG, JPEG, GIF, WebP or SVG image`);
  }
  if ((await files.size(file)) > MAX_IMAGE_BYTES) throw new Error(`${name} is larger than 20 MB`);
  const data = Buffer.from(await files.read(file)).toString('base64');
  const added = await add({ name, data });
  return { src: added.path, natural: { w: added.width, h: added.height } };
}

/** Replace Image as one undo step: the new src, and a height that keeps the width at the new aspect. */
export function replaceEdit(id: string, width: number, image: AddedImage): EditOp {
  const height = Math.max(1, Math.round((width * image.natural.h) / image.natural.w));
  return { op: 'batch', args: { title: 'Replace Image', ops: [
    { op: 'setAttr', args: { id, name: 'src', value: image.src } },
    { op: 'setStyle', args: { id, style: styleArgsPx({ height }) } },
  ] } };
}

export function electronImageFiles(parent: () => BrowserWindow | undefined): ImageFiles {
  return {
    async choose(title) {
      const opts: Electron.OpenDialogOptions = {
        title, buttonLabel: 'Choose', properties: ['openFile'],
        filters: [{ name: 'Images', extensions: [...IMAGE_EXTENSIONS] }],
      };
      const w = parent();
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
      return r.canceled ? undefined : r.filePaths[0];
    },
    size: async (path) => (await stat(path)).size,
    read: (path) => readFile(path),
  };
}
