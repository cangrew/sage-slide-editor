import { describe, expect, test } from 'vitest';
import {
  capitalized, EXCLUDED_REASON_TEXT, fileIcon, followHelp, lastComponent, modelHelp, stateText, stateTone, toolIcon, toolTitle,
  canRevertTurn, turnElementLabel, turnFileAction, turnFileNote, turnFileState, turnSummary,
} from '../src/renderer/src/claude/pane-text.ts';
import { allFiles, materialRows } from '../src/renderer/src/claude/material-tree.ts';
import { entryKey } from '../src/renderer/src/claude/drag.ts';
import type { LastTurnView, MaterialEntryView } from '../src/shared/state/claude.ts';

describe('tool rows', () => {
  test('the app tools get friendly titles and SDK tools keep their names', () => {
    // Arrange
    const names = ['talk_frame', 'talk_insert_beat', 'Read', 'mcp__x'];

    // Act
    const titles = names.map(toolTitle);

    // Assert
    expect(titles).toEqual(['Frame', 'Insert beat', 'Read', 'mcp__x']);
  });

  test('icons follow the Mac mapping with a wrench for unknown tools', () => {
    expect(['Edit', 'Bash', 'Grep', 'WebFetch', 'talk_state', 'Other'].map(toolIcon))
      .toEqual(['pencil', 'terminal', 'search', 'globe', 'scope', 'wrench']);
  });
});

describe('header', () => {
  test('idle says Claude before a session and Ready after one, unless the sidecar sent a message', () => {
    expect(stateText('idle', undefined, undefined)).toBe('Claude');
    expect(stateText('idle', undefined, 's1')).toBe('Ready');
    expect(stateText('idle', 'Budget reached', 's1')).toBe('Budget reached');
  });

  test('running always says Working and errors fall back to Error', () => {
    expect(stateText('running', 'ignored', undefined)).toBe('Working…');
    expect(stateText('starting', undefined, undefined)).toBe('Starting…');
    expect(stateText('error', undefined, undefined)).toBe('Error');
  });

  test('the dot is green when idle, orange while busy and red on error', () => {
    expect(['idle', 'starting', 'running', 'error'].map((p) => stateTone(p as never))).toEqual(['ok', 'busy', 'busy', 'error']);
  });

  test('the follow toggle explains both states', () => {
    expect(followHelp(true)).toContain('Click to pin');
    expect(followHelp(false)).toContain('pinned');
  });
});

describe('model help', () => {
  const models = [{ label: 'Opus 5.5', detail: 'Strong' }, { label: 'Haiku 5.5', detail: 'Fast' }];

  test('lists every model with its detail', () => {
    expect(modelHelp(models, undefined, 'claude-opus-5-5')).toBe('Claude model for the next message.\nOpus 5.5: Strong\nHaiku 5.5: Fast');
  });

  test('notes when the next message switches the running conversation', () => {
    expect(modelHelp(models, 'claude-haiku-5-5', 'claude-opus-5-5')).toContain('The conversation is on claude-haiku-5-5; the next message switches it.');
    expect(modelHelp(models, 'claude-opus-5-5', 'claude-opus-5-5')).not.toContain('switches');
  });
});

describe('material words', () => {
  test('file icons go by type and folders get a folder', () => {
    expect([fileIcon('a.pdf', false), fileIcon('b.PNG', false), fileIcon('c.tex', false), fileIcon('d.csv', false), fileIcon('e', false), fileIcon('f', true)])
      .toEqual(['pdf', 'photo', 'code', 'table', 'doc', 'folder']);
  });

  test('keys are capitalized word by word', () => {
    expect(capitalized('paper')).toBe('Paper');
    expect(capitalized('replication-package')).toBe('Replication-Package');
  });

  test('chips show the last path component', () => {
    expect(lastComponent('../paper/main.tex')).toBe('main.tex');
    expect(lastComponent('talk.json')).toBe('talk.json');
  });

  test('transcript keys are stable per entry kind', () => {
    expect(entryKey({ kind: 'tool', row: { id: 'x', name: 'Read', summary: '', status: 'done' } })).toBe('tx');
    expect(entryKey({ kind: 'notice', id: 3, text: '', isError: false })).toBe('n3');
  });
});

describe('material tree', () => {
  const folder = (absolutePath: string, name: string, children: MaterialEntryView['items'], omitted = 0) =>
    ({ absolutePath, name, isDirectory: true, children, omitted });
  const file = (absolutePath: string, name: string) => ({ absolutePath, name, isDirectory: false, omitted: 0 });
  const entries: MaterialEntryView[] = [
    { key: 'paper', path: '../paper', absolutePath: '/p', exists: true, isDirectory: true, omitted: 2,
      items: [folder('/p/fig', 'fig', [file('/p/fig/a.png', 'a.png')], 4), file('/p/main.tex', 'main.tex')] },
    { key: 'pdf', path: '../paper/main.pdf', absolutePath: '/p/main.pdf', exists: true, isDirectory: false, items: [], omitted: 0 },
    { key: 'gone', path: '../gone', absolutePath: '/gone', exists: false, isDirectory: false, items: [], omitted: 0 },
  ];

  test('folders start closed, with +N on cut folders and the N more marker', () => {
    // Act
    const rows = materialRows(entries, new Set());

    // Assert
    expect(rows.map((r) => r.kind)).toEqual(['header', 'item', 'item', 'more', 'header', 'item', 'header', 'missing']);
    const fig = rows[1];
    expect(fig?.kind === 'item' && fig.note).toBe('+4');
  });

  test('an open folder lists its children one level deeper', () => {
    const rows = materialRows(entries, new Set(['/p/fig']));
    const child = rows[2];
    expect(child?.kind === 'item' && [child.name, child.depth]).toEqual(['a.png', 1]);
  });

  test('every file is listed for stepping through previews, folders left out', () => {
    expect(allFiles(entries)).toEqual(['/p/fig/a.png', '/p/main.tex', '/p/main.pdf']);
  });
});

describe('turn review', () => {
  const turn = (over: Partial<LastTurnView> = {}): LastTurnView => ({
    turn: 4, status: 'review', files: ['talk.json', 'scenes/a.html'], beats: ['intro.hook'],
    elements: [{ id: 't1', beat: 'intro.hook' }, { id: 't2' }, { id: 't3' }], excluded: [], reverted: [], conflicts: [], ...over,
  });

  test('the summary counts files, beats and elements with singular and plural words', () => {
    // Arrange
    const many = turn();
    const one = turn({ files: ['talk.json'], beats: [], elements: [{ id: 'x' }] });

    // Act
    const texts = [turnSummary(many), turnSummary(one)];

    // Assert
    expect(texts).toEqual([
      'Claude changed 2 files: 1 beat, 3 elements.',
      'Claude changed 1 file: 1 element.',
    ]);
  });

  test('a turn with no beats or elements names only its files', () => {
    expect(turnSummary(turn({ beats: [], elements: [] }))).toBe('Claude changed 2 files.');
  });

  test('every excluded reason has its own explanation', () => {
    expect(EXCLUDED_REASON_TEXT).toEqual({
      mixed: 'Also changed by you or another program during the turn',
      created: 'Created by Claude, so there is nothing to restore',
      tooLarge: 'Too large to keep a copy for reverting',
      binary: 'Binary, so no copy was kept for reverting',
      external: "Written outside Claude's file tools",
      deleted: 'Deleted by Claude during the turn, so it cannot be restored',
    });
  });

  test('a file is changed, reverted or in conflict, and only changed ones can be reverted', () => {
    // Arrange
    const t = turn({ reverted: ['talk.json'], conflicts: ['scenes/a.html'] });

    // Act
    const states = ['talk.json', 'scenes/a.html', 'other.html'].map((f) => turnFileState(t, f));

    // Assert
    expect(states).toEqual(['reverted', 'conflict', 'changed']);
    expect(states.map(turnFileNote)).toEqual(['Reverted', 'Changed since the turn, so it was not reverted', undefined]);
  });

  test('a conflict file can be retried, a changed one reverted and a reverted one has no button', () => {
    expect((['changed', 'conflict', 'reverted'] as const).map(turnFileAction)).toEqual(['Revert', 'Retry', undefined]);
  });

  test('elements are labelled by id, with a note when Claude made them', () => {
    // Arrange
    const elements = [{ id: 'c5-eye', beat: 'tools.rr', made: 'claude' }, { id: 'tin', made: 'app' }, { id: 'x' }];

    // Act
    const labels = elements.map(turnElementLabel);

    // Assert
    expect(labels).toEqual(['c5-eye (made by Claude)', 'tin', 'x']);
  });

  test('the card offers Revert only while a file is left to revert', () => {
    expect(canRevertTurn(turn())).toBe(true);
    expect(canRevertTurn(turn({ reverted: ['talk.json'], conflicts: ['scenes/a.html'] }))).toBe(true);
    expect(canRevertTurn(turn({ reverted: ['talk.json', 'scenes/a.html'] }))).toBe(false);
    expect(canRevertTurn(turn({ files: [], excluded: [{ file: 'new.html', reason: 'created' }] }))).toBe(false);
  });

  test('a turn with no revertable files says so', () => {
    expect(turnSummary(turn({ files: [] }))).toBe('Nothing Claude changed can be reverted (1 beat, 3 elements).');
    expect(turnSummary(turn({ files: [], beats: [], elements: [] }))).toBe('Nothing Claude changed can be reverted.');
  });
});
