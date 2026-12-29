// The Publish feature's controller against a fake publish service and fake dialogs.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { memoryStore } from '@sage/app-core/platform';
import type { ExportParams, PublishService } from '@sage/app-core/publish-protocol';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { PublishController } from '../src/main/publish/publish-controller.ts';
import type { PublishDesktop } from '../src/main/publish/desktop.ts';

let dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function setup(savePick: string | undefined = undefined) {
  const base = mkdtempSync(join(tmpdir(), 'sage-pubctl-'));
  dirs.push(base);
  const root = join(base, 'My Talk.talk');
  mkdirSync(root);
  writeFileSync(join(root, 'talk.json'), JSON.stringify({ format: 'sage-talk/1', title: 'A Fine Talk' }));
  const page = join(root, 'build/public/x.html');
  mkdirSync(join(root, 'build/public'), { recursive: true });
  writeFileSync(page, '<html></html>');
  const exports: ExportParams[] = [];
  const service: PublishService = {
    publish: async (p) => {
      const path = join(root, `build/public/${p.slug ?? 'x'}.html`);
      writeFileSync(path, '<html>public</html>');
      return { path, bytes: 1_500_000, holds: 4, duration: 65, warnings: [] };
    },
    export: async (p) => { exports.push(p); return { kind: p.kind, dir: join(root, 'build/export'), files: [page], frames: 1, width: 1920, height: 1080, ms: 900, errors: [] }; },
    stage: async () => { throw new Error('not used'); },
    commit: async () => { throw new Error('not used'); },
    qrCodes: async () => ({ files: [] }),
  };
  const saves: { name: string; directory: string }[] = [];
  const desktop: PublishDesktop = {
    save: async (r, directory) => { saves.push({ name: r.name, directory }); return savePick; },
    chooseFolder: async () => undefined, reveal: () => {}, openInBrowser: async () => {}, open: async () => {},
  };
  const store = new Store<AppState>(initialState);
  const settings = memoryStore();
  const ctl = new PublishController({ store, settings, home: base, desktop, service: () => service });
  return { base, root, store, settings, ctl, saves, exports };
}

describe('PublishController', () => {
  it('starts the sheet over with the folder name as the slug when a beat-format talk opens', () => {
    // Arrange
    const { root, store, ctl } = setup();
    // Act
    ctl.opened({ root, kind: 'beatFormat' }, { path: join(root, 'build/index.html'), root, readOnly: false });
    // Assert
    expect(store.state.publish.canPublish).toBe(true);
    expect(store.state.publish.sheet.slug).toBe('my-talk');
    expect(store.state.publish.sheet.talkTitle).toBe('A Fine Talk');
    expect(store.state.publish.sheet.sites.map((s) => s.repo)).toEqual([null, null]);
  });

  it('cannot publish a legacy deck', () => {
    // Arrange
    const { root, store, ctl } = setup();
    // Act
    ctl.opened({ root, kind: 'legacy' }, { path: join(root, 'index.html'), root, readOnly: true });
    ctl.showPublish();
    // Assert
    expect(store.state.publish.canPublish).toBe(false);
    expect(store.state.publish.showingPublish).toBe(false);
  });

  it('shows the result line after publishing', async () => {
    // Arrange
    const { root, store, ctl } = setup();
    ctl.opened({ root, kind: 'beatFormat' }, { path: '', root, readOnly: false });
    // Act
    await ctl.publish();
    // Assert
    expect(store.state.publish.sheet.resultLine).toBe('1.50 MB · 4 holds · 1:05');
    expect(store.state.publish.sheet.phase).toEqual({ kind: 'done' });
  });

  it('exports nothing when the Save dialog is cancelled', async () => {
    // Arrange
    const { root, store, ctl, saves, exports, base } = setup(undefined);
    ctl.opened({ root, kind: 'beatFormat' }, { path: '', root, readOnly: false });
    // Act
    await ctl.startExport('pdf');
    // Assert
    expect(saves).toEqual([{ name: 'My Talk.pdf', directory: base }]);
    expect(exports).toEqual([]);
    expect(store.state.publish.showingExport).toBe(false);
  });

  it('adds the missing extension, remembers the folder and copies the PDF there', async () => {
    // Arrange
    const chosen = mkdtempSync(join(tmpdir(), 'sage-pubctl-out-'));
    dirs.push(chosen);
    const pick = setup(join(chosen, 'Slides'));
    pick.ctl.opened({ root: pick.root, kind: 'beatFormat' }, { path: '', root: pick.root, readOnly: false });
    // Act
    await pick.ctl.startExport('pdf');
    // Assert
    expect(pick.store.state.publish.showingExport).toBe(true);
    expect(pick.store.state.publish.export?.saved).toBe(join(chosen, 'Slides.pdf'));
    expect(pick.store.state.publish.export?.label).toBe('1 pages in 1 s');
    expect(pick.settings.get('export.directory')).toBe(chosen);
  });

  it('takes the slug from the file name chosen for Export Web Page', async () => {
    // Arrange
    const base = mkdtempSync(join(tmpdir(), 'sage-pubctl-out-'));
    dirs.push(base);
    const pick = setup(join(base, 'Great Talk!.html'));
    pick.ctl.opened({ root: pick.root, kind: 'beatFormat' }, { path: '', root: pick.root, readOnly: false });
    // Act
    await pick.ctl.exportWebPage();
    // Assert
    expect(pick.store.state.publish.sheet.slug).toBe('great-talk');
    expect(pick.store.state.publish.showingPublish).toBe(true);
    expect(pick.store.state.publish.sheet.savedCopy).toBe(join(base, 'Great Talk!.html'));
  });

  it('applies talk.exportProgress only while that kind of export runs', () => {
    // Arrange
    const { root, store, ctl } = setup();
    ctl.opened({ root, kind: 'beatFormat' }, { path: '', root, readOnly: false });
    // Act
    ctl.notification('talk.exportProgress', { kind: 'pdf', done: 1, total: 3 });
    // Assert
    expect(store.state.publish.export).toBeNull();
  });

  it('forgets everything when the talk closes', async () => {
    // Arrange
    const { root, store, ctl } = setup();
    ctl.opened({ root, kind: 'beatFormat' }, { path: '', root, readOnly: false });
    await ctl.publish();
    ctl.showPublish();
    // Act
    ctl.closed();
    // Assert
    expect(store.state.publish.canPublish).toBe(false);
    expect(store.state.publish.showingPublish).toBe(false);
    expect(store.state.publish.sheet.result).toBeNull();
    expect(store.state.publish.sheet.slug).toBe('');
  });
});
