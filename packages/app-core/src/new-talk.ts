// File > New Talk (port of NewTalk.swift): scaffolds a sage-talk/1 folder from the skill's
// `assets/starter-v2`, the same minimal working talk `scripts/new-talk.sh` copies (title, one
// chapter, the dark close, a backup and a public end card; it validates and builds as is). The
// title goes into talk.json. The app creates `<name>.talk` packages; any folder name works here.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { SidecarLocator, type LocatorInput } from './sidecar-locator.ts';
import { TalkPackage } from './talk-package.ts';

export type NewTalkErrorKind = 'noStarter' | 'notEmpty';

export class NewTalkError extends Error {
  readonly kind: NewTalkErrorKind;
  readonly folderName: string | undefined;
  constructor(kind: NewTalkErrorKind, folderName?: string) {
    super(kind === 'noStarter'
      ? 'The starter talk was not found in the app or the repository.'
      : `“${folderName ?? ''}” already exists and is not empty. Choose a new folder name.`);
    this.name = 'NewTalkError';
    this.kind = kind;
    this.folderName = folderName;
  }
}

/**
 * Copies file contents only (no extended attributes or modes): the bundled starter can carry a
 * sync client's identity attributes, which a new talk must not claim.
 */
function copyContents(source: string, dest: string): void {
  for (const name of readdirSync(source)) {
    if (name === '.DS_Store') continue;
    const from = join(source, name), to = join(dest, name);
    if (statSync(from).isDirectory()) {
      mkdirSync(to, { recursive: true });
      copyContents(from, to);
    } else {
      writeFileSync(to, readFileSync(from));
    }
  }
}

export const NewTalk = {
  /** Inside the bundled plugin (`<resources>/sidecar/plugin`). */
  starterPath: 'skills/academic-talk-film/assets/starter-v2',
  /** Inside a repository checkout. */
  repoStarterPath: 'skill/academic-talk-film/assets/starter-v2',

  /** The starter folder: inside a packaged app's bundled plugin, else the repository's skill. */
  starter(input: LocatorInput): string | undefined {
    const candidates: string[] = [];
    if (input.resources !== undefined && SidecarLocator.usesBundle(input)) {
      candidates.push(join(input.resources, 'sidecar/plugin', NewTalk.starterPath));
    }
    const repo = SidecarLocator.repoRoot(input);
    if (repo !== undefined) candidates.push(join(repo, NewTalk.repoStarterPath));
    return candidates.find((c) => existsSync(join(c, 'talk.json')));
  },

  /**
   * Copies the starter into `folder` (created; an existing folder must have no visible files) and
   * sets the title, by default the folder's name without the `.talk` extension.
   */
  create(folder: string, starter: string, title: string = TalkPackage.name(folder)): void {
    if (existsSync(folder)) {
      if (readdirSync(folder).some((n) => !n.startsWith('.'))) throw new NewTalkError('notEmpty', basename(folder));
    } else {
      mkdirSync(folder, { recursive: true });
    }
    copyContents(starter, folder);
    const spine = join(folder, 'talk.json');
    writeFileSync(spine, readFileSync(spine, 'utf8').replaceAll('"__TITLE__"', JSON.stringify(title)));
    const ignore = join(folder, '.gitignore');
    if (!existsSync(ignore)) writeFileSync(ignore, 'build/\n.sage/\n');
    const plan = join(folder, 'PLAN.md');
    if (!existsSync(plan)) writeFileSync(plan, `# ${title} · storyboard\n\n(see the skill's references/storyboard.md for the template)\n`);
  },
} as const;
