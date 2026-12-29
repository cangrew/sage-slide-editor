import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NewTalk, NewTalkError } from '../src/new-talk.ts';
import { Bundled } from '../src/process-transport.ts';
import { openTalkFolder, talkIsPackage, talkName } from '../src/talk-folder.ts';
import { TalkPackage } from '../src/talk-package.ts';
import { repoRoot } from './support/fixtures.ts';
import { tempDir, write } from './support/temp.ts';

const repoStarter = () => {
  const s = NewTalk.starter({ environment: { SAGE_REPO: repoRoot } });
  expect(s).toBeDefined();
  return s!;
};

describe('NewTalk', () => {
  it('finds the repository starter', () => {
    expect(repoStarter().endsWith('skill/academic-talk-film/assets/starter-v2')).toBe(true);
  });

  it('finds the bundled starter in a packaged app', () => {
    const res = tempDir();
    const starter = join(res, 'sidecar/plugin', NewTalk.starterPath);
    write(join(starter, 'talk.json'), '{}');
    chmodSync(write(join(res, Bundled.node), '#!/bin/sh\n'), 0o755);
    write(join(res, Bundled.sidecarDir, Bundled.entry));
    write(join(res, Bundled.sidecarDir, Bundled.manifest), '{}');
    expect(NewTalk.starter({ environment: {}, resources: res })).toBe(starter);
    expect(NewTalk.starter({ environment: {} })).toBeUndefined();
  });

  it('creates a titled talk from the starter', () => {
    const folder = join(tempDir(), 'My Talk');
    NewTalk.create(folder, repoStarter(), 'A "quoted" talk \\ here / slash');
    const json = JSON.parse(readFileSync(join(folder, 'talk.json'), 'utf8')) as Record<string, unknown>;
    expect(json['title']).toBe('A "quoted" talk \\ here / slash');
    expect(json['format']).toBe('sage-talk/1');
    expect(readFileSync(join(folder, 'talk.json'), 'utf8')).toContain('here / slash'); // slashes unescaped
    for (const f of ['theme.css', 'scenes/title.html', 'beats/title.js', 'assets/manrope-latin.woff2', '.gitignore', 'PLAN.md']) {
      expect(existsSync(join(folder, f)), f).toBe(true);
    }
    expect(openTalkFolder(folder).kind).toBe('beatFormat');
  });

  it('creates a talk package titled without the extension', () => {
    const folder = TalkPackage.packagePath(join(tempDir(), 'Untitled Talk'));
    expect(basename(folder)).toBe('Untitled Talk.talk');
    NewTalk.create(folder, repoStarter());
    expect((JSON.parse(readFileSync(join(folder, 'talk.json'), 'utf8')) as { title: string }).title).toBe('Untitled Talk');
    expect(readFileSync(join(folder, 'PLAN.md'), 'utf8').startsWith('# Untitled Talk · storyboard')).toBe(true);
    const t = openTalkFolder(folder);
    expect(t.kind === 'beatFormat' && talkIsPackage(t) && talkName(t) === 'Untitled Talk').toBe(true);
  });

  it('copies file contents only, skipping .DS_Store, and keeps an existing .gitignore and PLAN.md', () => {
    const starter = join(tempDir(), 'starter');
    write(join(starter, 'talk.json'), '{"title": "__TITLE__"}');
    write(join(starter, 'scenes/title.html'), '<div></div>');
    write(join(starter, '.DS_Store'), 'junk');
    write(join(starter, '.gitignore'), 'mine\n');
    write(join(starter, 'PLAN.md'), 'plan');
    const folder = join(tempDir(), 'T');
    NewTalk.create(folder, starter, 'T');
    expect(readFileSync(join(folder, 'scenes/title.html'), 'utf8')).toBe('<div></div>');
    expect(existsSync(join(folder, '.DS_Store'))).toBe(false);
    expect(readFileSync(join(folder, '.gitignore'), 'utf8')).toBe('mine\n');
    expect(readFileSync(join(folder, 'PLAN.md'), 'utf8')).toBe('plan');
  });

  it('refuses a non-empty folder, but accepts one with only hidden files', () => {
    const folder = tempDir();
    writeFileSync(join(folder, 'notes.txt'), 'keep');
    expect(() => NewTalk.create(folder, repoStarter(), 'T')).toThrow(new NewTalkError('notEmpty', basename(folder)));
    expect(() => NewTalk.create(folder, repoStarter(), 'T')).toThrow(`“${basename(folder)}” already exists and is not empty. Choose a new folder name.`);
    expect(existsSync(join(folder, 'talk.json'))).toBe(false);
    const hidden = tempDir();
    writeFileSync(join(hidden, '.keep'), '');
    NewTalk.create(hidden, repoStarter(), 'T');
    expect(existsSync(join(hidden, 'talk.json'))).toBe(true);
    expect(new NewTalkError('noStarter').message).toBe('The starter talk was not found in the app or the repository.');
  });
});
