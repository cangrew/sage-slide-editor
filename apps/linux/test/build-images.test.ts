// Insert Image and Replace Image: the file checks before reading, and the edits they make.
import { describe, expect, it } from 'vitest';
import type { AssetsAddParams, ComposeParams } from '@sage/app-core/build-protocol';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { BuildController, NO_IMAGE_STATUS } from '../src/main/build/controller.ts';
import { chooseImage, replaceEdit, MAX_IMAGE_BYTES, type AddedImage, type ImageFiles } from '../src/main/build/images.ts';
import { altEdit } from '../src/shared/commands/build.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';

const HOLD = { index: 7, at: 41, label: 'd4c', backup: false, chapter: 'tools', beat: 'tools.d4c' };
const IMG = { id: 'c5-x-image-0a1b', tag: 'img', left: 0, top: 0, width: 400, height: 300, fontSize: 16, movable: true, editable: false, src: 'assets/old.png' };
const ADDED: AddedImage = { src: 'assets/cat-1234abcd.png', natural: { w: 800, h: 200 } };

function fakeFiles(file: string | undefined, size = 10) {
  const calls: string[] = [];
  const files: ImageFiles = {
    choose: async () => { calls.push('choose'); return file; },
    size: async () => { calls.push('size'); return size; },
    read: async () => { calls.push('read'); return new Uint8Array([1, 2, 3]); },
  };
  const added: AssetsAddParams[] = [];
  const add = async (p: AssetsAddParams) => { calls.push('add'); added.push(p); return { path: 'assets/cat-1234abcd.png', width: 800, height: 200, existed: false }; };
  return { files, add, calls, added };
}

function setup(choose: () => Promise<AddedImage | undefined> = async () => ADDED) {
  const store = new Store<AppState>(initialState);
  store.patch('document', { holds: [HOLD] });
  store.patch('playback', { selectedHold: 7 });
  const composed: ComposeParams[] = [];
  const applied: EditOp[] = [];
  const ctl = new BuildController({
    store, editable: () => true,
    compose: async () => { throw new Error('unused'); },
    composeInsert: async (p) => { composed.push(p); return { op: { op: 'batch', args: { title: 'Insert Image', ops: [{ op: 'insertElement', args: { kind: 'image', root: 'c5', id: 'c5-x-image-0a1b' } }] } }, ids: ['c5-x-image-0a1b'] }; },
    activeRoot: async () => 'c5', saveText: async () => {}, selectAfterReload: () => () => {},
    apply: async (op) => { applied.push(op); return { ok: true } as never; },
    chooseImage: choose,
  });
  return { store, ctl, composed, applied };
}

describe('chooseImage', () => {
  it('sends the name and base64 bytes to assets.add and answers its path and natural size', async () => {
    // Arrange
    const f = fakeFiles('/home/me/Pictures/cat.png');
    // Act
    const got = await chooseImage(f.files, f.add, 'Insert Image');
    // Assert
    expect(f.calls).toEqual(['choose', 'size', 'read', 'add']);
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
    expect(f.calls).toEqual(['choose', 'size']);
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
});
