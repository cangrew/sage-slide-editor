// The preset gallery (Direct Building B6.6): category tabs, a search, and the Built-in, This talk and
// My library cards. Hover or focus previews a card on the element (B7.3); Enter or a click adds it.
// Create with Claude... ends every tab and asks Claude for a preset of that category (B6.10).
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { PresetCategory } from '@sage/app-core/animation-model';
import { send, useAppState } from '../store.ts';
import { Tabs } from '../shell/Tabs.tsx';
import { rightTabRequests } from '../App.tsx';
import {
  addCommand, askClaude, cardKey, CREATE_CARD, createCardTitle, galleryCards, galleryItems, galleryKeyIsOwn, gallerySections, GALLERY_TABS,
  nextPreview, previewCommand, previewGone, wrapFocus, type GalleryCard,
} from './gallery-model.ts';
const STEPS: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function PresetGallery({ beat, elementId, onDone }: { beat: string | null; elementId: string | null; onDone: () => void }) {
  const s = useAppState();
  const [category, setCategory] = useState<PresetCategory>('entrance');
  const [query, setQuery] = useState('');
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const sections = gallerySections(s.animations.catalog, category, query);
  const cards = galleryCards(sections);
  const items = galleryItems(sections); // the cards, then Create with Claude...
  const count = items.length;
  const createAt = items.indexOf(CREATE_CARD);
  const previewed = useRef<string | null>(null);
  const preview = (c: GalleryCard) => { const m = previewCommand(c, elementId); if (m) { previewed.current = cardKey(c); send(m); } };
  const stop = () => { if (previewed.current) send({ type: 'anim.previewStop' }); previewed.current = null; };
  // Leaving card c stops its preview only, falling back to the card that still has focus.
  const leave = (c: GalleryCard) => {
    const focused = cards[buttons.current.findIndex((b) => b !== null && b === document.activeElement)];
    const next = nextPreview(previewed.current, cardKey(c), focused ? cardKey(focused) : null);
    if (next === previewed.current) return;
    if (focused && next) preview(focused); else stop();
  };
  useEffect(() => stop, []); // however the gallery closes, a running preview ends
  const keys = cards.map(cardKey);
  // A previewed card the search filtered out unmounts without a mouseleave: end its preview.
  useEffect(() => { if (previewGone(previewed.current, keys)) stop(); }, [keys.join('\n')]);
  const add = (c: GalleryCard) => {
    const m = s.editing.canEdit ? addCommand(c, beat, elementId) : null;
    if (!m) return;
    stop();
    send(m);
    onDone();
  };
  const showTab = (tab: 'claude') => rightTabRequests.dispatchEvent(new CustomEvent('show', { detail: tab }));
  const create = () => {
    stop();
    askClaude(category, beat, elementId, { send, showTab });
    onDone();
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = STEPS[e.key];
    if (step === undefined) return;
    e.preventDefault();
    buttons.current[wrapFocus(i, step, count)]?.focus();
  };
  return (
    <div className="preset-gallery" role="dialog" aria-label="Add Animation"
      onKeyDown={(e) => { if (e.key === 'Escape') onDone(); else if (galleryKeyIsOwn(e.key)) e.stopPropagation(); }}>
      <Tabs value={category} onChange={setCategory} items={GALLERY_TABS} />
      <input type="search" className="gallery-search" placeholder="Search presets" value={query} autoFocus
        onChange={(e) => setQuery(e.target.value)} />
      {sections.length === 0 && <div className="placeholder">{query ? 'No presets match.' : 'No presets in this category.'}</div>}
      {sections.map((sec) => (
        <section key={sec.scope} className="gallery-section">
          <h4>{sec.title}</h4>
          {sec.cards.map((c) => {
            const i = cards.indexOf(c);
            return (
              <button key={c.id} type="button" className="gallery-card" data-id={`animations.gallery.${cardKey(c)}`}
                ref={(b) => { buttons.current[i] = b; }} title={c.description ?? c.name}
                aria-disabled={!s.editing.canEdit || !addCommand(c, beat, elementId)}
                onMouseEnter={() => preview(c)} onFocus={() => preview(c)} onMouseLeave={() => leave(c)} onBlur={() => leave(c)}
                onKeyDown={(e) => onKey(e, i)} onClick={() => add(c)}>
                {c.name}
                {c.claude && <span className="claude-badge" title="Made by Claude">Claude</span>}
              </button>
            );
          })}
        </section>
      ))}
      <button type="button" className="gallery-card gallery-create" data-id={`animations.gallery.${CREATE_CARD.id}`}
        ref={(b) => { buttons.current[createAt] = b; }} title={createCardTitle(category)}
        onFocus={stop} onKeyDown={(e) => onKey(e, createAt)} onClick={create}>
        {CREATE_CARD.name}
      </button>
    </div>
  );
}
