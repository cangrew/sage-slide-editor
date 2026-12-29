// Publish, export, site staging, settings and onboarding (Phase 7).
// Wires the feature into the app: command handlers, talk hooks, the Settings window and the
// first-run onboarding sheet.
import { app as electronApp, BrowserWindow } from 'electron';
import type { App } from '../app.ts';
import { electronPublishDesktop } from './desktop.ts';
import { OnboardingController } from './onboarding-controller.ts';
import { clientService, PublishController } from './publish-controller.ts';
import { SettingsController } from './settings-controller.ts';

export interface PublishFeature {
  publish: PublishController;
  onboarding: OnboardingController;
  settings: SettingsController;
}

const features = new WeakMap<App, PublishFeature>();

/** The installed feature (the self-test drives it directly). */
export function publishFeature(app: App): PublishFeature {
  const f = features.get(app);
  if (!f) throw new Error('the publish feature is not installed');
  return f;
}

const SETTINGS_WINDOW = { view: 'settings', width: 620, height: 330, minWidth: 480, minHeight: 280, title: 'Settings' } as const;

export function installPublish(app: App): void {
  const desktop = electronPublishDesktop(() => BrowserWindow.getFocusedWindow() ?? app.window);
  const publish = new PublishController({
    store: app.store, settings: app.settings, home: app.opts.home, desktop,
    service: () => clientService(app.sidecar.current?.client),
  });
  const onboarding = new OnboardingController({
    store: app.store, settings: app.settings, selfTesting: app.selfTesting,
    configuration: () => app.sidecar.configuration(), log: app.debug,
  });
  const settings = new SettingsController({ sites: publish.model.settings, desktop, changed: () => publish.sync() });
  features.set(app, { publish, onboarding, settings });
  app.talk.addHooks(publish);

  app.commands
    .on('publish.show', () => publish.showPublish())
    .on('publish.hide', () => publish.hidePublish())
    .on('publish.setSlug', (m) => publish.model.setSlug(m.slug))
    .on('publish.setPaperEntry', (m) => publish.model.setPaperEntry(m.value))
    .on('publish.setQR', (m) => publish.model.setQR(m.field, m.value))
    .on('publish.run', () => publish.publish())
    .on('publish.saveCopy', () => publish.saveCopy())
    .on('publish.reveal', () => publish.reveal())
    .on('publish.openInBrowser', () => publish.openInBrowser())
    .on('publish.makeQR', () => publish.model.makeQRCodes())
    .on('publish.stage', (m) => publish.stage(m.site))
    .on('publish.setCommitMessage', (m) => publish.model.setCommitMessage(m.site, m.message))
    .on('publish.commit', (m) => publish.commit(m.site))
    .on('export.webPage', () => publish.exportWebPage())
    .on('export.start', (m) => publish.startExport(m.kind))
    .on('export.hide', () => publish.hideExport())
    .on('export.reveal', () => { const p = publish.exportShown; if (p) desktop.reveal(p); })
    .on('export.open', async () => { const p = publish.exportShown; if (p) await desktop.open(p); })
    .on('onboarding.show', () => onboarding.present())
    .on('onboarding.recheck', () => onboarding.recheck())
    .on('onboarding.installBrowser', () => onboarding.installBrowser())
    .on('onboarding.done', () => onboarding.finish())
    .on('settings.open', () => { app.openView(SETTINGS_WINDOW); })
    .on('settings.chooseRepo', (m) => settings.chooseRepo(m.site))
    .on('settings.setRepo', (m) => settings.setRepo(m.site, m.path));

  // The onboarding checks' own sidecar stops with the app.
  electronApp.once('before-quit', () => { void onboarding.shutdown(); });
  onboarding.presentIfNeeded();
}
