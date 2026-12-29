import { describe, expect, it } from 'vitest';
import { BACKUPS_ID, UNGROUPED_ID, navigatorSections, sectionContaining, visibleHolds, type ChapterInfo } from '../src/navigator.ts';
import type { Hold } from '../src/talk-folder.ts';

const chapters: ChapterInfo[] = [
  { id: 'line', label: 'The line', at: 0, dark: false },
  { id: 'phone', label: 'Inside the phone', at: 27.6, dark: false },
  { id: 'omt', label: 'One more thing', at: 240.9, dark: true },
  { id: 'backup', label: 'Backup', at: 271.9, dark: true },
];
const h = (index: number, at: number, label: string, extra: Partial<Hold> = {}): Hold => ({ index, at, label, backup: false, ...extra });

describe('navigator grouping', () => {
  it('groups by chapter id in chapter order', () => {
    const s = navigatorSections([h(1, 5, 'Title', { chapter: 'line' }), h(2, 27.5, 'Never', { chapter: 'line' }), h(3, 36, 'Exploded', { chapter: 'phone' }), h(4, 250, 'Claude', { chapter: 'omt' })], chapters);
    expect(s.map((x) => x.id)).toStrictEqual(['line', 'phone', 'omt']);
    expect(s.map((x) => x.title)).toStrictEqual(['The line', 'Inside the phone', 'One more thing']);
    expect(s.map((x) => x.holds.map((y) => y.index))).toStrictEqual([[1, 2], [3], [4]]);
    expect(s.map((x) => x.dark)).toStrictEqual([false, false, true]);
  });

  it('backups get their own final section', () => {
    const s = navigatorSections([h(1, 5, 'Title', { chapter: 'line' }), h(2, 280, 'B1', { backup: true, chapter: 'backup' }), h(3, 290, 'B2', { backup: true, chapter: 'backup' })], chapters);
    expect(s.map((x) => x.id)).toStrictEqual(['line', BACKUPS_ID]);
    expect(s.at(-1)?.isBackup).toBe(true);
    expect(s.at(-1)?.dark).toBe(true);
    expect(s.at(-1)?.holds.map((x) => x.label)).toStrictEqual(['B1', 'B2']);
  });

  it('legacy holds fall back to chapter times', () => {
    const legacy = chapters.map((c) => ({ id: `c${c.at}`, label: c.label, at: c.at, dark: false }));
    const s = navigatorSections([h(1, 5, 'Title'), h(2, 27.5, 'Never'), h(3, 36, 'Exploded'), h(4, 300, 'B', { backup: true })], legacy);
    expect(s.map((x) => x.title)).toStrictEqual(['The line', 'Inside the phone', 'Backups']);
    expect(s[0]!.holds.map((x) => x.index)).toStrictEqual([1, 2]);
  });

  it('holds without chapters form one section', () => {
    const s = navigatorSections([h(1, 1, 'A'), h(2, 2, 'B')], []);
    expect(s.length).toBe(1);
    expect(s[0]!.id).toBe(UNGROUPED_ID);
    expect(s[0]!.title).toBe('Talk');
    expect(s[0]!.holds.length).toBe(2);
    expect(navigatorSections([h(1, 1, 'A', { chapter: 'z' })], [])[0]).toMatchObject({ id: 'z', title: 'z' });
  });

  it('empty chapter labels are numbered', () => {
    expect(navigatorSections([h(1, 1, 'A', { chapter: 'x' })], [{ id: 'x', label: '', at: 0, dark: false }])[0]!.title).toBe('Chapter 1');
  });

  it('a hold before every chapter belongs to the first', () => {
    expect(navigatorSections([h(1, 0, 'A')], [{ id: 'x', label: 'X', at: 2, dark: false }])[0]!.id).toBe('x');
  });

  it('collapsed sections are skipped for keyboard navigation', () => {
    const s = navigatorSections([h(1, 5, 'Title', { chapter: 'line' }), h(2, 36, 'Exploded', { chapter: 'phone' }), h(3, 41, 'Layout', { chapter: 'phone' })], chapters);
    expect(visibleHolds(s, new Set(['phone'])).map((x) => x.index)).toStrictEqual([1]);
    expect(sectionContaining(3, s)).toBe('phone');
    expect(sectionContaining(9, s)).toBeUndefined();
  });
});
