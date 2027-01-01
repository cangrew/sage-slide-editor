import { describe, expect, test } from 'vitest';
import {
  capitalized, contextChipHelp, contextChipLabel, contextChipTestId, fileIcon, followHelp, lastComponent, modelHelp, stateText, stateTone, toolIcon, toolTitle,
} from '../src/renderer/src/claude/pane-text.ts';
import { allFiles, materialRows } from '../src/renderer/src/claude/material-tree.ts';
import { entryKey } from '../src/renderer/src/claude/drag.ts';
import { isNewAsk } from '../src/renderer/src/claude/ask-focus.ts';
import { claudeCommands } from '../src/shared/commands/claude.ts';
import { initialClaude, type MaterialEntryView } from '../src/shared/state/claude.ts';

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

describe('context chip', () => {
  test('one element names its id and the beat', () => {
    expect(contextChipLabel({ selection: ['c5-eye'], beat: 'tools.rr', hold: 3, label: 'Retype' })).toBe('#c5-eye · tools.rr');
  });

  test('several elements are counted after the first id', () => {
    expect(contextChipLabel({ selection: ['a', 'b', 'c'], beat: 'dfb.needs' })).toBe('#a +2 · dfb.needs');
  });

  test('without a beat the hold label or number places it', () => {
    expect(contextChipLabel({ selection: ['a'], label: 'Intro' })).toBe('#a · Intro');
    expect(contextChipLabel({ selection: [], hold: 4 })).toBe('Hold 4');
  });

  test('a context with nothing to name falls back to its topic, then to Context', () => {
    expect(contextChipLabel({ selection: [], topic: 'preset' })).toBe('Preset');
    expect(contextChipLabel({ selection: [] })).toBe('Context');
  });

  test('the composer chip and the chips on sent messages have distinct test ids', () => {
    expect(contextChipTestId(true)).toBe('claude.context');
    expect(contextChipTestId(false)).toBe('claude.entryContext');
  });

  test('the tooltip says it goes with the next message and notes a pin', () => {
    const ctx = { selection: ['a'], beat: 'b' };
    expect(contextChipHelp(ctx, false)).toBe('Sent with the next message as context: #a · b. Click x to remove it.');
    expect(contextChipHelp(ctx, true)).toContain('Pinned by Ask Claude');
  });
});

describe('no chip without context', () => {
  test('no context gives no label and no tooltip', () => {
    expect(contextChipLabel(undefined)).toBeUndefined();
    expect(contextChipHelp(undefined, true)).toBeUndefined();
  });

  test('the initial state has no context and no pin', () => {
    expect(initialClaude.context).toBeUndefined();
    expect(initialClaude.contextPinned).toBeFalsy();
  });

  test('claude.removeContext is a declared command without arguments', () => {
    const removeContext = claudeCommands.find((c) => c.shape.type.value === 'claude.removeContext');
    expect(removeContext?.safeParse({ type: 'claude.removeContext' }).success).toBe(true);
  });
});

describe('ask focus', () => {
  test('only an ask made after the renderer loaded counts as new', () => {
    // Arrange: main had counted 3 asks before a reload; the composer took none since.
    const boot = 3;

    // Act
    const beforeMain = isNewAsk(3, undefined, 0);
    const afterReload = isNewAsk(3, boot, 0);
    const nextAsk = isNewAsk(4, boot, 0);
    const alreadyTaken = isNewAsk(4, boot, 4);

    // Assert
    expect([beforeMain, afterReload, nextAsk, alreadyTaken]).toEqual([false, false, true, false]);
  });
});
