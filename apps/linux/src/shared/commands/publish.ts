// Publish, export, site staging, settings and onboarding (Phase 7).
// This feature's commands (validated by the main process before they run).
import { z } from 'zod';
import { cmd } from './common.ts';

const site = z.enum(['personal', 'lab']);
/** A text field's value (slug, paper entry, URL, commit message). */
const field = z.string().max(2000);
const repoPath = z.string().max(4096);

export const publishCommands = [
  // The Publish sheet (File > Publish…).
  cmd('publish.show'),
  cmd('publish.hide'),
  cmd('publish.setSlug', { slug: z.string().max(200) }),
  cmd('publish.setPaperEntry', { value: field }),
  cmd('publish.setQR', { field: z.enum(['paper', 'slides', 'package']), value: field }),
  cmd('publish.run'),
  cmd('publish.saveCopy'),
  cmd('publish.reveal'),
  cmd('publish.openInBrowser'),
  cmd('publish.makeQR'),
  cmd('publish.stage', { site }),
  cmd('publish.setCommitMessage', { site, message: field }),
  cmd('publish.commit', { site }),
  // File > Export.
  cmd('export.webPage'),
  cmd('export.start', { kind: z.enum(['pdf', 'png']) }),
  cmd('export.hide'),
  cmd('export.reveal'),
  cmd('export.open'),
  // The onboarding sheet (first launch, Help > Setup Assistant…).
  cmd('onboarding.show'),
  cmd('onboarding.recheck'),
  cmd('onboarding.installBrowser'),
  cmd('onboarding.done'),
  // Settings (Edit > Settings…): the website repositories; an empty path clears one.
  cmd('settings.open'),
  cmd('settings.chooseRepo', { site }),
  cmd('settings.setRepo', { site, path: repoPath }),
] as const;
