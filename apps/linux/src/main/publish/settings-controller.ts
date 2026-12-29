// Edit > Settings… (SettingsView.swift): where the two website repositories are, kept in the
// settings file under site.personal.repo and site.lab.repo. Empty until the user chooses them,
// so nothing is ever staged into a repository by default.
import { SiteSettings } from '@sage/app-core/publish-model';
import { siteTitle, type Site } from '@sage/app-core/publish-protocol';
import type { PublishDesktop } from './desktop.ts';

export interface SettingsControllerOptions {
  sites: SiteSettings;
  desktop: PublishDesktop;
  /** Called after a repository changed (the Publish sheet and the Settings window follow). */
  changed: () => void;
}

export class SettingsController {
  constructor(private readonly opts: SettingsControllerOptions) {}

  setRepo(site: Site, path: string): void {
    this.opts.sites.setRepo(path, site);
    this.opts.changed();
  }

  async chooseRepo(site: Site): Promise<void> {
    const title = siteTitle(site);
    const picked = await this.opts.desktop.chooseFolder(
      `${title} repository`, `Choose the ${title.toLowerCase()}'s repository folder.`, this.opts.sites.repo(site));
    if (picked) this.setRepo(site, picked);
  }
}
