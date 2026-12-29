// Pure pieces of the Publish feature: save locations, diff tints, the export view, and the
// onboarding and Settings controllers' rules.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { memoryStore } from '@sage/app-core/platform';
import { SiteSettings } from '@sage/app-core/publish-model';
import { exportDirectory, rememberExportDirectory, talkTitle, withExtension } from '../src/main/publish/save-location.ts';
import { exportShown, exportSuggestedName, exportView, phaseView } from '../src/main/publish/publish-view.ts';
import { OnboardingController } from '../src/main/publish/onboarding-controller.ts';
import { SettingsController } from '../src/main/publish/settings-controller.ts';
import { diffLines, diffTone, plural } from '../src/renderer/src/publish/diff-lines.ts';
import { Store } from '../src/main/state/store.ts';
import { initialState, type AppState } from '../src/shared/state.ts';

const result = { kind: 'pdf' as const, dir: '/t/build/export', files: ['/t/build/export/t.pdf'], frames: 3, width: 1920, height: 1080, ms: 2400, errors: [] };

describe('save locations', () => {
  it('opens in the remembered folder when it still exists', () => {
    // Arrange
    const settings = memoryStore({ 'export.directory': '/data/exports' });
    // Act
    const dir = exportDirectory(settings, '/home/u', (p) => p === '/data/exports');
    // Assert
    expect(dir).toBe('/data/exports');
  });

  it('falls back to the Desktop, then to the home folder', () => {
    // Arrange
    const settings = memoryStore({ 'export.directory': '/gone' });
    // Act
    const withDesktop = exportDirectory(settings, '/home/u', (p) => p === '/home/u/Desktop');
    const without = exportDirectory(settings, '/home/u', () => false);
    // Assert
    expect(withDesktop).toBe('/home/u/Desktop');
    expect(without).toBe('/home/u');
  });

  it('remembers the folder of the chosen file', () => {
    // Arrange
    const settings = memoryStore();
    // Act
    rememberExportDirectory(settings, '/data/talks/My Talk.pdf');
    // Assert
    expect(settings.get('export.directory')).toBe('/data/talks');
  });

  it('adds the extension GTK leaves out, but never to a folder of PNGs', () => {
    // Arrange, Act, Assert
    expect(withExtension('/d/Slides', 'pdf')).toBe('/d/Slides.pdf');
    expect(withExtension('/d/Slides.PDF', 'pdf')).toBe('/d/Slides.PDF');
    expect(withExtension('/d/page.html', 'html')).toBe('/d/page.html');
    expect(withExtension('/d/My Talk PNGs', 'folder')).toBe('/d/My Talk PNGs');
  });

  it('reads the talk title from talk.json and gives an empty one otherwise', () => {
    // Arrange
    const dir = mkdtempSync(join(tmpdir(), 'sage-title-'));
    try {
      writeFileSync(join(dir, 'talk.json'), '{"title":"Repair"}');
      const empty = mkdtempSync(join(dir, 'x-'));
      // Act, Assert
      expect(talkTitle(dir)).toBe('Repair');
      expect(talkTitle(empty)).toBe('');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('diff lines', () => {
  it('tints headers, additions, removals and hunks like the Mac sheet', () => {
    // Arrange, Act, Assert
    expect(diffTone('+++ b/x.yaml')).toBe('meta');
    expect(diffTone('diff --git a/x b/x')).toBe('meta');
    expect(diffTone('+    - label: "slides"')).toBe('added');
    expect(diffTone('-old')).toBe('removed');
    expect(diffTone('@@ -4,6 +4,8 @@')).toBe('hunk');
    expect(diffTone('   links:')).toBe('plain');
  });

  it('keeps empty lines as a space so they keep their height', () => {
    // Arrange, Act
    const lines = diffLines('a\n\n+b');
    // Assert
    expect(lines).toEqual([{ text: 'a', tone: 'plain' }, { text: ' ', tone: 'plain' }, { text: '+b', tone: 'added' }]);
  });

  it('pluralizes counts', () => {
    expect(plural(1, 'warning')).toBe('1 warning');
    expect(plural(2, 'page error')).toBe('2 page errors');
  });
});

describe('export view', () => {
  it('shows the saved copy first, then the PDF', () => {
    // Arrange
    const done = { kind: 'pdf' as const, done: 3, total: 3, phase: { kind: 'done' as const }, result, saved: undefined };
    // Act, Assert
    expect(exportShown(done)).toBe('/t/build/export/t.pdf');
    expect(exportShown({ ...done, saved: '/home/u/T.pdf' })).toBe('/home/u/T.pdf');
    expect(exportShown({ ...done, result: undefined })).toBeNull();
  });

  it('reports the progress and the finished label', () => {
    // Arrange
    const running = { kind: 'pdf' as const, done: 1, total: 4, phase: { kind: 'running' as const }, result: undefined, saved: undefined };
    // Act
    const v = exportView(running);
    const finished = exportView({ ...running, done: 3, total: 3, phase: { kind: 'done' }, result });
    // Assert
    expect(v?.fraction).toBe(0.25);
    expect(v?.label).toBe('Rendering frame 1 of 4…');
    expect(finished?.label).toBe('3 pages in 2 s');
    expect(exportView(undefined)).toBeNull();
  });

  it('suggests a PDF file or a folder of PNGs', () => {
    expect(exportSuggestedName('pdf', 'ISSTA')).toBe('ISSTA.pdf');
    expect(exportSuggestedName('png', 'ISSTA')).toBe('ISSTA PNGs');
    expect(phaseView({ kind: 'failed', message: 'no' })).toEqual({ kind: 'failed', message: 'no' });
  });
});

describe('onboarding controller', () => {
  const make = (settings = memoryStore(), selfTesting = false) => {
    const store = new Store<AppState>(initialState);
    const ctl = new OnboardingController({
      store, settings, selfTesting, log: () => {},
      configuration: () => { throw new Error('No sidecar here.'); },
    });
    return { store, ctl, settings };
  };

  it('shows the sheet on the first launch, with the runtime step failing when there is no sidecar', async () => {
    // Arrange
    const { store, ctl } = make();
    // Act
    ctl.presentIfNeeded();
    await ctl.recheck();
    // Assert
    expect(store.state.publish.showingOnboarding).toBe(true);
    expect(store.state.publish.onboarding?.steps[0]).toEqual({ kind: 'runtime', status: 'failed', title: 'Node runtime', detail: 'No sidecar here.' });
  });

  it('never shows the sheet by itself again once done, nor in the self-test', async () => {
    // Arrange
    const first = make();
    first.ctl.present();
    // Act
    await first.ctl.finish();
    const again = make(first.settings);
    again.ctl.presentIfNeeded();
    const selfTest = make(memoryStore(), true);
    selfTest.ctl.presentIfNeeded();
    // Assert
    expect(first.store.state.publish.showingOnboarding).toBe(false);
    expect(first.settings.get('onboardingCompleted.v1')).toBe(true);
    expect(again.store.state.publish.showingOnboarding).toBe(false);
    expect(selfTest.store.state.publish.showingOnboarding).toBe(false);
  });
});

describe('settings controller', () => {
  it('stores a chosen repository, and clears it with an empty path', async () => {
    // Arrange
    const store = memoryStore();
    const sites = new SiteSettings(store);
    let changes = 0;
    const ctl = new SettingsController({
      sites, changed: () => { changes += 1; },
      desktop: { save: async () => undefined, chooseFolder: async () => '/src/site', reveal: () => {}, openInBrowser: async () => {}, open: async () => {} },
    });
    // Act
    await ctl.chooseRepo('personal');
    const chosen = store.get('site.personal.repo');
    ctl.setRepo('personal', '');
    // Assert
    expect(chosen).toBe('/src/site');
    expect(store.get('site.personal.repo')).toBeUndefined();
    expect(changes).toBe(2);
  });
});
