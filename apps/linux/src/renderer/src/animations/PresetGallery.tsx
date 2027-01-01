// The preset gallery (Direct Building B6.6): category tabs, a search, and the Built-in, This talk and
// My library cards. Hover or focus previews a card on the element (B7.3); Enter or a click adds it.
import { useRef, useState, type KeyboardEvent } from 'react';
import type { PresetCategory } from '@sage/app-core/animation-model';
import { send, useAppState } from '../store.ts';
import { Tabs } from '../shell/Tabs.tsx';
import { addCommand, galleryCards, gallerySections, GALLERY_TABS, previewCommand, wrapFocus, type GalleryCard } from './gallery-model.ts';

const STEPS: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function PresetGallery({ beat, elementId, onDone }: { beat: string | null; elementId: string | null; onDone: () => void }) {
  const s = useAppState();
  const [category, setCategory] = useState<PresetCategory>('entrance');
  const [query, setQuery] = useState('');
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const sections = gallerySections(s.animations.catalog, category, query);
  const cards = galleryCards(sections);
  const preview = (c: GalleryCard) => { const m = previewCommand(c, elementId); if (m) send(m); };
  const stop = () => { if (elementId) send({ type: 'anim.previewStop' }); };
  const add = (c: GalleryCard) => {
    const m = s.editing.canEdit ? addCommand(c, beat, elementId) : null;
    if (!m) return;
    stop();
    send(m);
    onDone();
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = STEPS[e.key];
    if (step === undefined) return;
    e.preventDefault();
    buttons.current[wrapFocus(i, step, cards.length)]?.focus();
  };
  return (
    <div className="preset-gallery" role="dialog" aria-label="Add Animation">
      <Tabs value={category} onChange={setCategory} items={GALLERY_TABS} />
      <input type="search" className="gallery-search" placeholder="Search presets" value={query} autoFocus
        onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') onDone(); }} />
      {sections.length === 0 && <div className="placeholder">{query ? 'No presets match.' : 'No presets in this category.'}</div>}
      {sections.map((sec) => (
        <section key={sec.scope} className="gallery-section">
          <h4>{sec.title}</h4>
          {sec.cards.map((c) => {
            const i = cards.indexOf(c);
            return (
              <button key={c.id} type="button" className="gallery-card" data-id={`animations.gallery.${c.scope}.${c.id}`}
                ref={(b) => { buttons.current[i] = b; }} title={c.description ?? c.name}
                aria-disabled={!s.editing.canEdit || !addCommand(c, beat, elementId)}
                onMouseEnter={() => preview(c)} onFocus={() => preview(c)} onMouseLeave={stop} onBlur={stop}
                onKeyDown={(e) => onKey(e, i)} onClick={() => add(c)}>
                {c.name}
                {c.claude && <span className="claude-badge" title="Made by Claude">Claude</span>}
              </button>
            );
          })}
        </section>
      ))}
    </div>
  );
}
