import { describe, expect, it } from 'vitest';
import type { PresetCardView } from '../src/shared/state/animations.ts';
import {
  addCommand, askClaude, askClaudeCommand, cardKey, CREATE_CARD, createCardTitle, galleryCards, galleryItems, galleryKeyIsOwn, GALLERY_TABS,
  galleryRequests, gallerySections, nextPreview, previewCommand, previewGone, wrapFocus,
} from '../src/renderer/src/animations/gallery-model.ts';

const catalog: PresetCardView[] = [
  { id: 'swing', name: 'Swing In', category: 'entrance', scope: 'talk', description: 'A gentle swing', made: 'claude' },
  { id: 'fly-in', name: 'Fly In', category: 'entrance', scope: 'builtin', description: null, made: 'app' },
  { id: 'my-drop', name: 'Drop', category: 'entrance', scope: 'library', description: 'Falls in' },
  { id: 'fade-in', name: 'Fade In', category: 'entrance', scope: 'builtin', description: null },
  { id: 'pulse', name: 'Pulse', category: 'emphasis', scope: 'builtin', description: null },
];

const ids = (category: string, query = '') => gallerySections(catalog, category, query).map((s) => [s.scope, s.cards.map((c) => c.id)]);

describe('gallery model', () => {
  it('orders sections Built-in, This talk, My library and drops empty ones', () => {
    expect(ids('entrance')).toEqual([['builtin', ['fly-in', 'fade-in']], ['talk', ['swing']], ['library', ['my-drop']]]);
    expect(ids('emphasis')).toEqual([['builtin', ['pulse']]]);
    expect(ids('path')).toEqual([]);
  });

  it('filters by category and by a case-insensitive search of name, id and description', () => {
    expect(ids('entrance', 'FADE')).toEqual([['builtin', ['fade-in']]]);
    expect(ids('entrance', 'falls')).toEqual([['library', ['my-drop']]]);
    expect(ids('entrance', '  swing ')).toEqual([['talk', ['swing']]]);
    expect(ids('entrance', 'pulse')).toEqual([]);
  });

  it('badges only presets Claude made', () => {
    const cards = galleryCards(gallerySections(catalog, 'entrance', ''));
    expect(cards.map((c) => [c.id, c.claude])).toEqual([['fly-in', false], ['fade-in', false], ['swing', true], ['my-drop', false]]);
  });

  it('wraps focus around both ends', () => {
    expect(wrapFocus(3, 1, 4)).toBe(0);
    expect(wrapFocus(0, -1, 4)).toBe(3);
    expect(wrapFocus(1, 1, 4)).toBe(2);
    expect(wrapFocus(-1, 1, 4)).toBe(0);
    expect(wrapFocus(0, 1, 0)).toBe(-1);
  });

  it('builds anim.add and anim.preview for the selected element', () => {
    const [card] = galleryCards(gallerySections(catalog, 'entrance', 'swing'));
    expect(addCommand(card!, 'line.title', 'box')).toEqual({ type: 'anim.add', ref: 'line.title', sel: '#box', preset: 'swing', scope: 'talk' });
    expect(previewCommand(card!, 'box')).toEqual({ type: 'anim.preview', target: 'box', preset: 'swing', scope: 'talk' });
    expect(addCommand(card!, null, 'box')).toBeNull();
    expect(previewCommand(card!, null)).toBeNull();
  });

  it('sends scope library so a My library card is copied into talk.json', () => {
    const [card] = galleryCards(gallerySections(catalog, 'entrance', 'drop'));
    expect(addCommand(card!, 'line.title', 'box')).toMatchObject({ preset: 'my-drop', scope: 'library' });
  });

  it('hides a built-in that a talk preset of the same id shadows', () => {
    const shadowed = [...catalog, { id: 'fly-in', name: 'Fly In', category: 'entrance', scope: 'talk', description: null } as const];
    expect(gallerySections(shadowed, 'entrance', '').map((s) => [s.scope, s.cards.map((c) => c.id)]))
      .toEqual([['builtin', ['fade-in']], ['talk', ['swing', 'fly-in']], ['library', ['my-drop']]]);
  });

  it('opens the gallery once per animations.show that asks for it', () => {
    const take = galleryRequests();
    expect(take({ gallery: true, shown: 1 }, true)).toBe(true);
    expect(take({ gallery: true, shown: 1 }, true)).toBe(false); // a tab switch remounts the pane
    expect(take({ gallery: false, shown: 2 }, true)).toBe(false);
    expect(take({ gallery: true, shown: 3 }, true)).toBe(true);
  });

  it('does not open the gallery without a beat and a named element, and still takes the request', () => {
    const take = galleryRequests();
    expect(take({ gallery: true, shown: 1 }, false)).toBe(false);
    expect(take({ gallery: true, shown: 1 }, true)).toBe(false);
  });

  it('keeps previewing the focused card when the mouse leaves it', () => {
    expect(nextPreview('builtin.fly-in', 'builtin.fly-in', 'builtin.fly-in')).toBe('builtin.fly-in');
    expect(nextPreview('builtin.fly-in', 'builtin.fly-in', 'talk.swing')).toBe('talk.swing');
    expect(nextPreview('builtin.fly-in', 'builtin.fly-in', null)).toBeNull();
    expect(nextPreview('talk.swing', 'builtin.fly-in', null)).toBe('talk.swing');
  });

  it('ends a preview whose card the search filtered out', () => {
    const keys = galleryCards(gallerySections(catalog, 'entrance', 'swing')).map(cardKey);
    expect(previewGone('builtin.fly-in', keys)).toBe(true);
    expect(previewGone('talk.swing', keys)).toBe(false);
    expect(previewGone(null, keys)).toBe(false);
  });

  it('keeps the arrow, Enter and Space keys from driving the canvas behind the gallery', () => {
    expect(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', ' '].every(galleryKeyIsOwn)).toBe(true);
    expect(galleryKeyIsOwn('a')).toBe(false);
  });

  it('ends every category tab with Create with Claude..., whatever the search', () => {
    for (const [category] of GALLERY_TABS) {
      for (const query of ['', 'swing', 'no such preset']) {
        const items = galleryItems(gallerySections(catalog, category, query));
        expect(items.at(-1)).toBe(CREATE_CARD);
        expect(items.filter((c) => c === CREATE_CARD)).toHaveLength(1);
      }
    }
    expect(galleryItems(gallerySections(catalog, 'entrance', 'swing')).map((c) => c.name)).toEqual(['Swing In', 'Create with Claude...']);
  });

  it('asks Claude for a preset of the tab category, with the element and beat when there are some', () => {
    expect(askClaudeCommand('entrance', 'line.title', 'box')).toEqual({
      type: 'claude.askAbout', topic: 'preset', category: 'entrance', id: 'box', beat: 'line.title',
      draft: 'Create an entrance preset that ',
    });
    expect(askClaudeCommand('path', null, null)).toEqual({
      type: 'claude.askAbout', topic: 'preset', category: 'path', draft: 'Create a motion path preset that ',
    });
    expect(askClaudeCommand('emphasis', null, 'box')).toEqual({
      type: 'claude.askAbout', topic: 'preset', category: 'emphasis', id: 'box', draft: 'Create an emphasis preset that ',
    });
  });

  it('brings up the Claude tab after the ask, so the chip and the draft show', () => {
    const calls: unknown[] = [];
    askClaude('exit', 'line.title', 'box', { send: (m) => calls.push(m), showTab: (t) => calls.push(['tab', t]) });
    expect(calls).toEqual([askClaudeCommand('exit', 'line.title', 'box'), ['tab', 'claude']]);
  });

  it('names the category in the tooltip as the draft does', () => {
    expect(GALLERY_TABS.map(([c]) => createCardTitle(c))).toEqual([
      'Ask Claude to create an entrance preset', 'Ask Claude to create an emphasis preset',
      'Ask Claude to create an exit preset', 'Ask Claude to create a motion path preset',
    ]);
  });
});
