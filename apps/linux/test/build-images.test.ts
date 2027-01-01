// Insert Image and Replace Image: the file checks before reading, and the edits they make.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AssetsAddParams, ComposeParams } from '@sage/app-core/build-protocol';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { ObjectClipboard } from '../src/main/build/clipboard.ts';
import { BuildController, BUSY_IMAGE_STATUS, NO_ASSETS_MESSAGE, NO_IMAGE_STATUS, PASTE_TOO_LARGE_STATUS } from '../src/main/build/controller.ts';
import { checkDrop, chooseImage, clampToStage, openImage, replaceEdit, DROP_REFUSED_STATUS, MAX_IMAGE_BYTES, type AddedImage, type ImageFiles } from '../src/main/build/images.ts';
import { altCommit, altEdit } from '../src/shared/commands/build.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';

const HOLD = { index: 7, at: 41, label: 'd4c', backup: false, chapter: 'tools', beat: 'tools.d4c' };
const IMG = { id: 'c5-x-image-0a1b', tag: 'img', left: 0, top: 0, width: 400, height: 300, fontSize: 16, movable: true, editable: false, src: 'assets/old.png' };
const ADDED: AddedImage = { src: 'assets/cat-1234abcd.png', natural: { w: 800, h: 200 } };

function fakeFiles(file: string | undefined, size = 10, opts: { isFile?: boolean; bytes?: Uint8Array } = {}) {
  const calls: string[] = [];
  const files: ImageFiles = {
    choose: async () => { calls.push('choose'); return file; },
    open: async () => {
      calls.push('open');
      return {
        stat: async () => { calls.push('stat'); return { isFile: opts.isFile ?? true, size }; },
        read: async (max) => { calls.push(`read ${max}`); return (opts.bytes ?? new Uint8Array([1, 2, 3])).subarray(0, max); },
        close: async () => { calls.push('close'); },
      };
    },
  };
  const added: AssetsAddParams[] = [];
  const add = async (p: AssetsAddParams) => { calls.push('add'); added.push(p); return { path: 'assets/cat-1234abcd.png', width: 800, height: 200, existed: false }; };
  return { files, add, calls, added };
}

/** A controller over one hold; `hasImageHooks` false builds it without addAsset and systemImage. */
function setup(choose: () => Promise<AddedImage | undefined> = async () => ADDED, systemImage: () => Promise<Uint8Array | undefined> = async () => undefined, hasImageHooks = true) {
  const calls: string[] = [];
  const added: AssetsAddParams[] = [];
  const store = new Store<AppState>(initialState);
  store.patch('document', { holds: [HOLD] });
  store.patch('playback', { selectedHold: 7 });
  const composed: ComposeParams[] = [];
  const applied: EditOp[] = [];
  const ctl = new BuildController({
    store, editable: () => true,
    compose: async () => { throw new Error('unused'); },
    composeInsert: async (p) => { calls.push('compose'); composed.push(p); return { op: { op: 'batch', args: { title: 'Insert Image', ops: [{ op: 'insertElement', args: { kind: 'image', root: 'c5', id: 'c5-x-image-0a1b' } }] } }, ids: ['c5-x-image-0a1b'] }; },
    activeRoot: async () => 'c5', saveText: async () => {}, selectAfterReload: () => () => {},
    apply: async (op) => { applied.push(op); return { ok: true } as never; },
    chooseImage: choose, clipboard: new ObjectClipboard(),
    ...(hasImageHooks ? {
      systemImage,
      addAsset: async (p: AssetsAddParams) => { calls.push('add'); added.push(p); return { path: ADDED.src, width: 800, height: 200, existed: false }; },
    } : {}),
    composeDuplicate: async () => { throw new Error('unused'); }, element: async () => { throw new Error('unused'); },
    stack: async () => null,
  });
  return { store, ctl, composed, applied, calls, added };
}

describe('chooseImage', () => {
  it('sends the name and base64 bytes to assets.add and answers its path and natural size', async () => {
    // Arrange
    const f = fakeFiles('/home/me/Pictures/cat.png');
    // Act
    const got = await chooseImage(f.files, f.add, 'Insert Image');
    // Assert
    expect(f.calls).toEqual(['choose', 'open', 'stat', `read ${MAX_IMAGE_BYTES + 1}`, 'close', 'add']);
    expect(f.added).toEqual([{ name: 'cat.png', data: 'AQID' }]);
    expect(got).toEqual(ADDED);
  });

  it('does nothing when the dialog is cancelled', async () => {
    // Arrange
    const f = fakeFiles(undefined);
    // Act
    const got = await chooseImage(f.files, f.add, 'Insert Image');
    // Assert
    expect(got).toBeUndefined();
    expect(f.calls).toEqual(['choose']);
  });

  it('refuses a file over 20 MB before reading it', async () => {
    // Arrange
    const f = fakeFiles('/tmp/huge.png', MAX_IMAGE_BYTES + 1);
    // Act
    const got = chooseImage(f.files, f.add, 'Insert Image');
    // Assert
    await expect(got).rejects.toThrow(/20 MB/);
    expect(f.calls).toEqual(['choose', 'open', 'stat', 'close']);
  });

  it('refuses a file that is not a regular file before reading it', async () => {
    // Arrange: a FIFO or a link to /dev/zero stats as size 0.
    const f = fakeFiles('/tmp/z.png', 0, { isFile: false });
    // Act
    const got = chooseImage(f.files, f.add, 'Insert Image');
    // Assert
    await expect(got).rejects.toThrow(/not a regular file/);
    expect(f.calls).toEqual(['choose', 'open', 'stat', 'close']);
  });

  it('refuses a file that yields more than 20 MB although it stats smaller', async () => {
    // Arrange: it grew between the stat and the read.
    const f = fakeFiles('/tmp/grow.png', 0, { bytes: new Uint8Array(MAX_IMAGE_BYTES + 5) });
    // Act
    const got = chooseImage(f.files, f.add, 'Insert Image');
    // Assert
    await expect(got).rejects.toThrow(/20 MB/);
    expect(f.added).toEqual([]);
    expect(f.calls.at(-1)).toBe('close');
  });

  it('refuses an unsupported image type before reading it', async () => {
    // Arrange
    const f = fakeFiles('/tmp/scan.bmp');
    // Act
    const got = chooseImage(f.files, f.add, 'Insert Image');
    // Assert
    await expect(got).rejects.toThrow(/unsupported-image/);
    expect(f.calls).toEqual(['choose']);
  });
});

describe('openImage', () => {
  const dir = () => mkdtempSync(join(tmpdir(), 'sage-img-'));

  it('reads at most the bound from a regular file', async () => {
    // Arrange
    const d = dir();
    writeFileSync(join(d, 'a.png'), Buffer.from([1, 2, 3, 4, 5]));
    // Act
    const h = await openImage(join(d, 'a.png'));
    const s = await h.stat();
    const bytes = await h.read(3);
    await h.close();
    rmSync(d, { recursive: true });
    // Assert
    expect(s).toEqual({ isFile: true, size: 5 });
    expect([...bytes]).toEqual([1, 2, 3]);
  });

  it('answers a FIFO and a link to /dev/zero as not regular files, without hanging', async () => {
    // Arrange
    const d = dir();
    execFileSync('mkfifo', [join(d, 'f.png')]);
    symlinkSync('/dev/zero', join(d, 'z.png'));
    // Act
    const stats = await Promise.all(['f.png', 'z.png'].map(async (n) => {
      const h = await openImage(join(d, n));
      try { return (await h.stat()).isFile; } finally { await h.close(); }
    }));
    rmSync(d, { recursive: true });
    // Assert
    expect(stats).toEqual([false, false]);
  });
});

describe('image edits', () => {
  it('inserts an image at the selected beat with its src and natural size', async () => {
    // Arrange
    const { ctl, composed, applied } = setup();
    // Act
    const ok = await ctl.insertImage();
    // Assert
    expect(ok).toBe(true);
    expect(composed).toEqual([{ intent: 'insert', kind: 'image', beat: 'tools.d4c', root: 'c5', src: ADDED.src, natural: ADDED.natural }]);
    expect(applied).toHaveLength(1);
  });

  it('inserts nothing when the dialog is cancelled', async () => {
    // Arrange
    const { ctl, composed, applied } = setup(async () => undefined);
    // Act
    const ok = await ctl.insertImage();
    // Assert
    expect(ok).toBe(false);
    expect(composed).toEqual([]);
    expect(applied).toEqual([]);
  });

  it('shows a refused file as an error and inserts nothing', async () => {
    // Arrange
    const { store, ctl, applied } = setup(async () => { throw new Error('unsupported-image: expected a PNG'); });
    // Act
    const ok = await ctl.insertImage();
    // Assert
    expect(ok).toBe(false);
    expect(store.state.error).toMatch(/unsupported-image/);
    expect(applied).toEqual([]);
  });

  it('replaces the selected image as one batch of setAttr src and setStyle height', async () => {
    // Arrange: 400 px wide, the new image is 4:1, so it becomes 100 px high.
    const { store, ctl, applied } = setup();
    store.patch('editing', { canEdit: true, selection: IMG });
    // Act
    const ok = await ctl.replaceImage();
    // Assert
    expect(ok).toBe(true);
    expect(applied).toEqual([replaceEdit(IMG.id, IMG.width, ADDED)]);
    expect(replaceEdit(IMG.id, IMG.width, ADDED)).toEqual({ op: 'batch', args: { title: 'Replace Image', ops: [
      { op: 'setAttr', args: { id: IMG.id, name: 'src', value: ADDED.src } },
      { op: 'setStyle', args: { id: IMG.id, style: { height: 100 } } },
    ] } });
  });

  it('sizes Replace from the selection as it is after the dialog', async () => {
    // Arrange: the image is resized to 200 px wide while the dialog is open.
    let store!: Store<AppState>;
    const s = setup(async () => { store.patch('editing', { selection: { ...IMG, width: 200 } }); return ADDED; });
    store = s.store;
    store.patch('editing', { canEdit: true, selection: IMG });
    // Act
    const ok = await s.ctl.replaceImage();
    // Assert
    expect(ok).toBe(true);
    expect(s.applied).toEqual([replaceEdit(IMG.id, 200, ADDED)]);
  });

  it('refuses Replace when the image is gone after the dialog', async () => {
    // Arrange
    let store!: Store<AppState>;
    const s = setup(async () => { store.patch('editing', { selection: null }); return ADDED; });
    store = s.store;
    store.patch('editing', { canEdit: true, selection: IMG });
    // Act
    const ok = await s.ctl.replaceImage();
    // Assert
    expect(ok).toBe(false);
    expect(s.applied).toEqual([]);
  });

  it('refuses Replace when the selection is not an image', async () => {
    // Arrange
    const { store, ctl, applied } = setup();
    store.patch('editing', { canEdit: true, selection: { ...IMG, tag: 'div' } });
    // Act
    const ok = await ctl.replaceImage();
    // Assert
    expect(ok).toBe(false);
    expect(store.state.status).toBe(NO_IMAGE_STATUS);
    expect(applied).toEqual([]);
  });

  it('writes alt text as one setAttr', () => {
    // Act
    const op = altEdit(IMG.id, 'A cat on a mat');
    // Assert
    expect(op).toEqual({ op: 'setAttr', args: { id: IMG.id, name: 'alt', value: 'A cat on a mat' } });
  });

  it('commits alt="" on an image with no alt, and nothing for an unchanged alt', () => {
    // Act
    const missing = altCommit(IMG.id, undefined, '');
    const same = altCommit(IMG.id, '', '');
    const changed = altCommit(IMG.id, '', 'A cat');
    // Assert
    expect(missing).toEqual(altEdit(IMG.id, ''));
    expect(same).toBeUndefined();
    expect(changed).toEqual(altEdit(IMG.id, 'A cat'));
  });
});

describe('image drop and system clipboard paste', () => {
  const drop = (over: Record<string, unknown> = {}) => ({ type: 'drop', name: 'cat.png', mime: 'image/png', data: 'AQID', x: 300, y: 200, ...over });

  it('clamps the drop point to the stage', () => {
    // Act
    const got = checkDrop(drop({ x: 5000, y: -20 }));
    // Assert
    expect(got).toEqual({ name: 'cat.png', data: 'AQID', at: { x: 1920, y: 0 } });
    expect(clampToStage({ x: 12.5, y: 2000 })).toEqual({ x: 12.5, y: 1080 });
  });

  it('ignores an oversize payload, a .html name and a NaN point, with a status line', async () => {
    // Arrange: 20 MB and 3 bytes of base64 decode to one byte over the cap.
    const big = 'A'.repeat(Math.ceil((MAX_IMAGE_BYTES + 1) / 3) * 4);
    const forged = [drop({ data: big }), drop({ name: 'page.html' }), drop({ x: Number.NaN }), drop({ name: 'x.png.html' })];
    const { store, ctl, calls } = setup();
    for (const raw of forged) {
      store.set('status', '');
      // Act
      const ok = await ctl.drop(raw);
      // Assert
      expect(checkDrop(raw)).toBeUndefined();
      expect(ok).toBe(false);
      expect(store.state.status).toBe(DROP_REFUSED_STATUS);
    }
    expect(calls).toEqual([]);
  });

  it('adds a valid drop with assets.add, then inserts it with one compose centred at the point', async () => {
    // Arrange
    const { ctl, calls, added, composed, applied } = setup();
    // Act
    const ok = await ctl.drop(drop());
    // Assert
    expect(ok).toBe(true);
    expect(calls).toEqual(['add', 'compose']);
    expect(added).toEqual([{ name: 'cat.png', data: 'AQID' }]);
    expect(composed).toEqual([{ intent: 'insert', kind: 'image', beat: 'tools.d4c', root: 'c5', src: ADDED.src, natural: ADDED.natural, at: { x: 300, y: 200 } }]);
    expect(applied).toHaveLength(1);
  });

  it('pastes a system clipboard image as PNG bytes when the object clipboard is empty', async () => {
    // Arrange
    const { ctl, calls, added, composed } = setup(undefined, async () => new Uint8Array([1, 2, 3]));
    // Act
    const ok = await ctl.paste();
    // Assert
    expect(ok).toBe(true);
    expect(calls).toEqual(['add', 'compose']);
    expect(added).toEqual([{ name: 'pasted.png', data: 'AQID' }]);
    expect(composed[0]).toMatchObject({ intent: 'insert', kind: 'image', src: ADDED.src });
  });

  it('refuses a system clipboard image over 20 MB before sending it to assets.add', async () => {
    // Arrange
    const { store, ctl, calls } = setup(undefined, async () => new Uint8Array(MAX_IMAGE_BYTES + 1));
    // Act
    const ok = await ctl.paste();
    // Assert
    expect(ok).toBe(false);
    expect(calls).toEqual([]);
    expect(store.state.status).toBe(PASTE_TOO_LARGE_STATUS);
  });

  it('adds only one of two overlapping drops', async () => {
    // Arrange
    const { store, ctl, calls } = setup();
    // Act
    const [a, b] = await Promise.all([ctl.drop(drop()), ctl.drop(drop({ name: 'dog.png' }))]);
    // Assert
    expect([a, b]).toEqual([true, false]);
    expect(calls).toEqual(['add', 'compose']);
    expect(store.state.status).toBe(BUSY_IMAGE_STATUS);
    expect(await ctl.drop(drop())).toBe(true);
  });

  it('refuses a drop and ignores Paste on a controller built without addAsset and systemImage', async () => {
    // Arrange: other building steps construct the controller without the image hooks.
    const { store, ctl, calls } = setup(undefined, undefined, false);
    // Act
    const pasted = await ctl.paste();
    const dropped = await ctl.drop(drop());
    // Assert
    expect(pasted).toBe(false);
    expect(dropped).toBe(false);
    expect(calls).toEqual([]);
    expect(store.state.error).toBe(`Could not add the image: ${NO_ASSETS_MESSAGE}`);
  });

  it('does nothing on Paste when both clipboards are empty', async () => {
    // Arrange
    const { store, ctl, calls, applied } = setup();
    // Act
    const ok = await ctl.paste();
    // Assert
    expect(ok).toBe(false);
    expect(calls).toEqual([]);
    expect(applied).toEqual([]);
    expect(store.state.error).toBeFalsy();
  });
});
