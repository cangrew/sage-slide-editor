import { describe, expect, it } from 'vitest';
import { undoStatusAfterChange, withRebuildStatus } from '../src/main/canvas/undo-status.ts';

describe('undoStatusAfterChange', () => {
  it('says nothing for the app\'s own writes', () => {
    expect(undoStatusAfterChange('app', ['scenes/a.html'], 0)).toBeUndefined();
    expect(undoStatusAfterChange('app', ['scenes/a.html'], 2)).toBeUndefined();
  });

  it('names Claude and says the undo history was kept when nothing was dropped', () => {
    expect(undoStatusAfterChange('claude', ['scenes/b.html'], 0)).toBe('Claude changed: scenes/b.html. Undo history kept.');
  });

  it('counts one dropped entry for a Claude change', () => {
    expect(undoStatusAfterChange('claude', ['scenes/a.html'], 1)).toBe('Claude changed: scenes/a.html. Dropped 1 undo entry that depended on it.');
  });

  it('counts several dropped entries for a Claude change', () => {
    expect(undoStatusAfterChange('claude', ['scenes/a.html', 'talk.json'], 3)).toBe('Claude changed: scenes/a.html, talk.json. Dropped 3 undo entries that depended on it.');
  });

  it('keeps the history for an outside change that touched no entry', () => {
    expect(undoStatusAfterChange('external', ['theme.css'], 0)).toBe('Changed: theme.css. Undo history kept.');
  });

  it('counts one and several dropped entries for an outside change', () => {
    expect(undoStatusAfterChange('external', ['theme.css'], 1)).toBe('Changed: theme.css. Dropped 1 undo entry that depended on it.');
    expect(undoStatusAfterChange('external', ['theme.css'], 4)).toBe('Changed: theme.css. Dropped 4 undo entries that depended on it.');
  });

  it('lists at most three paths and counts the rest', () => {
    const paths = ['a.html', 'b.html', 'c.html', 'd.html', 'e.html'];
    expect(undoStatusAfterChange('external', paths, 0)).toBe('Changed: a.html, b.html, c.html and 2 more. Undo history kept.');
  });
});

describe('withRebuildStatus', () => {
  it('keeps the undo status in front of the rebuild status', () => {
    expect(withRebuildStatus('Claude changed: b.html. Undo history kept.', 'Rebuilt in 12 ms')).toBe('Claude changed: b.html. Undo history kept. Rebuilt in 12 ms');
  });

  it('keeps the undo status alone when there is no rebuild status', () => {
    expect(withRebuildStatus('Changed: a.html. Dropped 1 undo entry that depended on it.', null)).toBe('Changed: a.html. Dropped 1 undo entry that depended on it.');
  });
});
