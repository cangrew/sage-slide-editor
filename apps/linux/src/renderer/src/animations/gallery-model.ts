// The preset gallery's view model (Direct Building B6.6): the catalog of one category, searched
// and split into Built-in, This talk and My library, plus the commands a card sends. Pure.
import type { PresetCategory } from '@sage/app-core/animation-model';
import type { CommandOf } from '../../../shared/commands.ts';
import type { PresetCardView, PresetScope } from '../../../shared/state/animations.ts';

export const GALLERY_TABS: [PresetCategory, string][] = [
  ['entrance', 'Entrance'], ['emphasis', 'Emphasis'], ['exit', 'Exit'], ['path', 'Motion Paths'],
];
const SECTIONS: readonly (readonly [PresetScope, string])[] = [['builtin', 'Built-in'], ['talk', 'This talk'], ['library', 'My library']];

export interface GalleryCard {
  id: string;
  name: string;
  scope: PresetScope;
  description: string | null;
  /** Claude made it: the card shows a Claude badge. */
  claude: boolean;
}

export interface GallerySection {
  scope: PresetScope;
  title: string;
  cards: GalleryCard[];
}

const toCard = (p: PresetCardView): GalleryCard => ({
  id: p.id, name: p.name, scope: p.scope, description: p.description, claude: p.made === 'claude',
});

const matches = (p: PresetCardView, q: string): boolean =>
  !q || [p.name, p.id, p.description ?? ''].some((t) => t.toLowerCase().includes(q));

/** A built-in that a talk preset of the same id shadows: plain preset: id plays the talk one. */
const shadowedBy = (catalog: readonly PresetCardView[]) => {
  const talk = new Set(catalog.filter((p) => p.scope === 'talk').map((p) => p.id));
  return (p: PresetCardView): boolean => p.scope === 'builtin' && talk.has(p.id);
};

/** The category's presets matching query, by section in gallery order; empty sections are left out. */
export function gallerySections(catalog: readonly PresetCardView[], category: string, query: string): GallerySection[] {
  const q = query.trim().toLowerCase();
  const shadowed = shadowedBy(catalog);
  const shown = catalog.filter((p) => p.category === category && !shadowed(p) && matches(p, q));
  return SECTIONS
    .map(([scope, title]) => ({ scope, title, cards: shown.filter((p) => p.scope === scope).map(toCard) }))
    .filter((s) => s.cards.length > 0);
}

/** A card's identity across renders: cards are rebuilt each render, so compare keys, not objects. */
export const cardKey = (c: GalleryCard): string => `${c.scope}.${c.id}`;

/** The cards in focus order. */
export const galleryCards = (sections: readonly GallerySection[]): GalleryCard[] => sections.flatMap((s) => s.cards);

/** The card that ends every tab, search or not (B6.10): it asks Claude to make a preset. */
export const CREATE_CARD = { id: 'create-with-claude', name: 'Create with Claude...' } as const;
export type GalleryItem = GalleryCard | typeof CREATE_CARD;

/** The cards then Create with Claude..., in focus order. */
export const galleryItems = (sections: readonly GallerySection[]): GalleryItem[] => [...galleryCards(sections), CREATE_CARD];

/** How the draft names a preset of each category. */
const DRAFT_KINDS: Readonly<Record<PresetCategory, string>> = { entrance: 'an entrance', emphasis: 'an emphasis', exit: 'an exit', path: 'a motion path' };

/** The category with its article, as the draft and the card's tooltip name it ('an entrance'). */
export const presetKind = (category: PresetCategory): string => DRAFT_KINDS[category];

/** The Create with Claude... card's tooltip on the category's tab. */
export const createCardTitle = (category: PresetCategory): string => `Ask Claude to create ${presetKind(category)} preset`;

/** Asks Claude for a preset of category (about the element on beat ref when there is one), prefilling a draft to finish. */
export function askClaudeCommand(category: PresetCategory, ref: string | null, elementId: string | null): CommandOf<'claude.askAbout'> {
  return {
    type: 'claude.askAbout', topic: 'preset', category,
    ...(elementId ? { id: elementId } : {}), ...(ref ? { beat: ref } : {}),
    draft: `Create ${presetKind(category)} preset that `,
  };
}

/** What Create with Claude... needs from the app: the command sink and the right pane's tab switch. */
export interface AskClaudeIo {
  send: (m: CommandOf<'claude.askAbout'>) => void;
  showTab: (tab: 'claude') => void;
}

/** Asks Claude for the preset, then brings up the Claude tab: the gallery sits in the Animation tab, which hides the chip and the draft. */
export function askClaude(category: PresetCategory, ref: string | null, elementId: string | null, io: AskClaudeIo): void {
  io.send(askClaudeCommand(category, ref, elementId));
  io.showTab('claude');
}

/** The card focused after moving delta from index among count cards, wrapping at both ends; -1 when there are none. */
export function wrapFocus(index: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  const from = index < 0 ? (delta > 0 ? -1 : 0) : index;
  return (((from + delta) % count) + count) % count;
}

/** Adds the card's preset for the element on beat ref (a library preset is copied in), or null without both. */
export function addCommand(card: GalleryCard, ref: string | null, elementId: string | null): CommandOf<'anim.add'> | null {
  return ref && elementId ? { type: 'anim.add', ref, sel: `#${elementId}`, preset: card.id, scope: card.scope } : null;
}

/** Previews the card's preset on the element (B7.3), or null without one. */
export function previewCommand(card: GalleryCard, elementId: string | null): CommandOf<'anim.preview'> | null {
  return elementId ? { type: 'anim.preview', target: elementId, preset: card.id, scope: card.scope } : null;
}

/** The card previewing after the mouse or focus leaves card left: the card that still has focus, or none. */
export function nextPreview(previewed: string | null, left: string, focused: string | null): string | null {
  return previewed === left ? focused : previewed;
}

/** The previewed card is no longer shown (filtered out by the search, or the catalog reloaded). */
export const previewGone = (previewed: string | null, keys: readonly string[]): boolean =>
  previewed !== null && !keys.includes(previewed);

const OWN_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', ' ']);
/** The gallery handles this key itself: it must not reach the window keys that drive the canvas. */
export const galleryKeyIsOwn = (key: string): boolean => OWN_KEYS.has(key);

/**
 * Answers once per animations.show that asked for the gallery, so a tab switch (which remounts the pane)
 * does not reopen it. Without a beat and a named element (canPick false) the request is taken but refused.
 */
export function galleryRequests(): (a: { gallery: boolean; shown: number }, canPick: boolean) => boolean {
  let takenAt = -1;
  return ({ gallery, shown }, canPick) => {
    if (!gallery || shown === takenAt) return false;
    takenAt = shown;
    return canPick;
  };
}
