// The navigator's chapter grouping (PLAN 5.2). Port of Navigator.swift.

import type { Hold } from './talk-folder.ts';

/**
 * A chapter as the engine reports it (`T.chapters`): beat-format talks carry `id` and `dark`,
 * legacy decks only `at` and `label`.
 */
export interface ChapterInfo {
  id: string;
  label: string;
  at: number;
  dark: boolean;
}

/** One collapsible group in the navigator. */
export interface NavigatorSection {
  id: string;
  title: string;
  dark: boolean;
  isBackup: boolean;
  holds: readonly Hold[];
}

export const BACKUPS_ID = '__backups';
export const UNGROUPED_ID = '__talk';

/**
 * Groups holds by chapter, in chapter order, with every backup hold moved to a final "Backups"
 * section. A hold belongs to the chapter named by `hold.chapter` when that id is known, else to
 * the last chapter starting at or before the hold (legacy decks). Chapters with no holds are
 * left out.
 */
export function navigatorSections(holds: readonly Hold[], chapters: readonly ChapterInfo[]): NavigatorSection[] {
  const byID = new Map<string, ChapterInfo>();
  for (const c of chapters) if (!byID.has(c.id)) byID.set(c.id, c);
  const sorted = chapters.map((c, i) => ({ c, i })).sort((a, b) => a.c.at - b.c.at || a.i - b.i).map((x) => x.c);
  const chapterOf = (h: Hold): ChapterInfo | undefined => {
    const known = h.chapter !== undefined ? byID.get(h.chapter) : undefined;
    return known ?? sorted.findLast((c) => c.at <= h.at + 1e-6) ?? sorted[0];
  };

  const groups = new Map<string, NavigatorSection>();
  const backups: Hold[] = [];
  let backupsDark = false;
  for (const h of [...holds].sort((a, b) => a.index - b.index)) {
    const c = chapterOf(h);
    if (h.backup) {
      backups.push(h);
      backupsDark = backupsDark || (c?.dark ?? false);
      continue;
    }
    const id = c?.id ?? h.chapter ?? UNGROUPED_ID;
    const existing = groups.get(id);
    if (existing) {
      groups.set(id, { ...existing, holds: [...existing.holds, h] });
      continue;
    }
    const title = c ? (c.label === '' ? `Chapter ${groups.size + 1}` : c.label) : (h.chapter ?? 'Talk');
    groups.set(id, { id, title, dark: c?.dark ?? false, isBackup: false, holds: [h] });
  }
  const out = [...groups.values()];
  return backups.length === 0
    ? out
    : [...out, { id: BACKUPS_ID, title: 'Backups', dark: backupsDark, isBackup: true, holds: backups }];
}

/** Holds in navigator order with collapsed sections skipped (keyboard navigation). */
export function visibleHolds(sections: readonly NavigatorSection[], collapsed: ReadonlySet<string>): Hold[] {
  return sections.filter((s) => !collapsed.has(s.id)).flatMap((s) => s.holds);
}

/** The section holding the hold with index `holdIndex`, for revealing it in a collapsed chapter. */
export function sectionContaining(holdIndex: number, sections: readonly NavigatorSection[]): string | undefined {
  return sections.find((s) => s.holds.some((h) => h.index === holdIndex))?.id;
}
