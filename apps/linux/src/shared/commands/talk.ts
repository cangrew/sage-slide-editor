// File-level commands: opening, creating, closing and converting talks.
import { cmd, path } from './common.ts';

export const talkCommands = [
  cmd('talk.openDialog'),
  cmd('talk.newDialog'),
  cmd('talk.open', { path }),
  cmd('talk.close'),
  cmd('talk.reveal'),
  cmd('talk.convertToPackage'),
  cmd('talk.dismissPackageOffer'),
  cmd('status.clearError'),
] as const;
