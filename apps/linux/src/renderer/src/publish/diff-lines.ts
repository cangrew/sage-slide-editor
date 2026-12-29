// The lines of a unified diff with their tint (DiffText in PublishSheet.swift).

export type DiffTone = 'meta' | 'added' | 'removed' | 'hunk' | 'plain';

export interface DiffLine {
  text: string;
  tone: DiffTone;
}

export function diffTone(line: string): DiffTone {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) return 'meta';
  if (line.startsWith('+')) return 'added';
  if (line.startsWith('-')) return 'removed';
  if (line.startsWith('@@')) return 'hunk';
  return 'plain';
}

/** Every line, empty ones kept (shown as a space so they keep their height). */
export function diffLines(diff: string): DiffLine[] {
  return diff.split('\n').map((text) => ({ text: text === '' ? ' ' : text, tone: diffTone(text) }));
}

/** "1 warning" / "3 warnings". */
export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
