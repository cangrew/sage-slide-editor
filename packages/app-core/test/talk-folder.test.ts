import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TalkFolderError, filmPath, filmURL, holdFromWire, openTalkFolder, parseCPList, talkDisplayName } from '../src/talk-folder.ts';
import { tempDir, write } from './support/temp.ts';

describe('TalkFolder', () => {
  it('parses a cplist', () => {
    const holds = parseCPList('1 5.0 Title\n2 13.5 Fifteen years\njunk\n3 20.5 Where it was measured\n4 30');
    expect(holds.map((h) => h.at)).toStrictEqual([5, 13.5, 20.5, 30]);
    expect(holds[1]!.label).toBe('Fifteen years');
    expect(holds[3]!.label).toBe('');
    expect(holds[0]!.backup).toBe(false);
  });

  it('detects a legacy deck', () => {
    const dir = tempDir();
    write(join(dir, 'index.html'));
    write(join(dir, 'talk.js'));
    const t = openTalkFolder(dir);
    expect(t.kind).toBe('legacy');
    expect(filmPath(t)).toBe(join(dir, 'index.html'));
    expect(new URL(filmURL(t, 12.5)).search).toBe('?t=12.5&capture');
    expect(new URL(filmURL(t, 3, false)).search).toBe('?t=3');
  });

  it('detects a beat-format talk', () => {
    const dir = join(tempDir(), 'talks', 'issta26');
    write(join(dir, 'talk.json'), '{}');
    const t = openTalkFolder(dir + '/');
    expect(t.kind).toBe('beatFormat');
    expect(t.root).toBe(dir);
    expect(filmPath(t)).toBe(join(dir, 'build/index.html'));
    expect(talkDisplayName(t)).toBe('talks/issta26');
  });

  it('rejects a non-talk', () => {
    const p = join(tempDir(), 'nope');
    expect(() => openTalkFolder(p)).toThrow(TalkFolderError);
    expect(() => openTalkFolder(p)).toThrow(`${p} is not a talk folder (expected talk.json, or index.html with talk.js).`);
  });

  it('maps a wire hold to an app hold', () => {
    expect(holdFromWire({ index: 2, at: 1, label: 'L', backup: true, beat: 'c.b', chapter: 'c', auto: true }))
      .toStrictEqual({ index: 2, at: 1, label: 'L', backup: true, chapter: 'c', beat: 'c.b' });
  });
});
