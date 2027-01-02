import { describe, expect, it } from 'vitest';
import type { PresetCardView } from '../src/shared/state/animations.ts';
import { addCommand, cardKey, galleryCards, galleryKeyIsOwn, galleryRequests, gallerySections, nextPreview, previewCommand, previewGone, wrapFocus } from '../src/renderer/src/animations/gallery-model.ts';

const catalog: PresetCardView[] = [
  { id: 'swing', name: 'Swing In', category: 'entrance', scope: 'talk', description: 'A gentle swing', made: 'claude' },
  { id: 'fly-in', name: 'Fly In', category: 'entrance', scope: 'builtin', description: null, made: 'app' },
  { id: 'my-drop', name: 'Drop', category: 'entrance', scope: 'library', description: 'Falls in', made: null },
  { id: 'fade-in', name: 'Fade In', category: 'entrance', scope: 'builtin', description: null, made: null },
  { id: 'pulse', name: 'Pulse', category: 'emphasis', scope: 'builtin', description: null, made: null },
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
    const shadowed = [...catalog, { id: 'fly-in', name: 'Fly In', category: 'entrance', scope: 'talk', description: null, made: null } as const];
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
});
