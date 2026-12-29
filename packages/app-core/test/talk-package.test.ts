// `.talk` packages: recognition, naming, and the in-place conversion of a plain talk folder.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openTalkFolder, talkIsPackage, talkName } from '../src/talk-folder.ts';
import { TalkPackage, TalkPackageError } from '../src/talk-package.ts';
import { beatTalk, tempDir, write } from './support/temp.ts';

describe('TalkPackage', () => {
  it('recognises a package and names it without the extension', () => {
    const t = openTalkFolder(beatTalk(join(tempDir(), 'My Talk.talk')));
    expect(t.kind).toBe('beatFormat');
    expect(talkIsPackage(t)).toBe(true);
    expect(talkName(t)).toBe('My Talk');
    expect(TalkPackage.canConvert(t)).toBe(false);
    const plain = openTalkFolder(beatTalk(join(tempDir(), 'issta.v2')));
    expect(talkIsPackage(plain)).toBe(false);
    expect(talkName(plain)).toBe('issta.v2');
    expect(TalkPackage.canConvert(plain)).toBe(true);
    expect(TalkPackage.isPackage('/x/Y.TALK')).toBe(true);
  });

  it('packageURL adds the extension once', () => {
    expect(basename(TalkPackage.packagePath('/t/Untitled Talk'))).toBe('Untitled Talk.talk');
    expect(basename(TalkPackage.packagePath('/t/Untitled Talk.talk'))).toBe('Untitled Talk.talk');
  });

  it('converts a plain folder in place', () => {
    const base = tempDir();
    const folder = beatTalk(join(base, 'issta26'));
    const dest = TalkPackage.convert(folder);
    expect(basename(dest)).toBe('issta26.talk');
    expect(dirname(dest)).toBe(base);
    expect(existsSync(folder)).toBe(false);
    expect(readFileSync(join(dest, 'scenes/title.html'), 'utf8')).toBe('<div></div>');
    expect(talkIsPackage(openTalkFolder(dest))).toBe(true);
  });

  it('refuses when the target exists', () => {
    const base = tempDir();
    const folder = beatTalk(join(base, 't'));
    mkdirSync(join(base, 't.talk'));
    expect(() => TalkPackage.convert(folder)).toThrow(new TalkPackageError('targetExists', join(base, 't.talk')));
    expect(() => TalkPackage.convert(folder)).toThrow('“t.talk” already exists next to the talk folder. Rename or move it first.');
    expect(existsSync(join(folder, 'talk.json'))).toBe(true);
  });

  it('refuses legacy decks and packages', () => {
    const legacy = join(tempDir(), 'old');
    write(join(legacy, 'index.html'), '<!doctype html>');
    write(join(legacy, 'talk.js'));
    expect(() => TalkPackage.convert(legacy)).toThrow(TalkPackageError);
    expect(() => TalkPackage.convert(legacy)).toThrow('is not a plain talk folder, so it cannot be converted to a .talk package.');
    const pkg = beatTalk(join(tempDir(), 'p.talk'));
    expect(() => TalkPackage.convert(pkg)).toThrow(TalkPackageError);
    expect(existsSync(pkg)).toBe(true);
  });

  it('finds the enclosing git repository', () => {
    const repo = tempDir();
    mkdirSync(join(repo, '.git'));
    const talk = beatTalk(join(repo, 'paper/talk'));
    expect(TalkPackage.gitRepository(talk)).toBe(repo);
    // A worktree or submodule has a .git file.
    const wt = tempDir();
    write(join(wt, '.git'), 'gitdir: /elsewhere');
    expect(TalkPackage.gitRepository(beatTalk(join(wt, 't')))).toBe(wt);
    expect(TalkPackage.gitRepository(tempDir())).toBeUndefined();
  });
});
