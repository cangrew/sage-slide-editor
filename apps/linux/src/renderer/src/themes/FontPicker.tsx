// A Google Fonts search picker (FontPicker.swift): the Fontsource catalog through the sidecar,
// a search field, a category filter and the matching families. The search itself runs in the
// main process (FontPickerModel, debounced); this only shows its state.
import { useEffect, useRef, useState } from 'react';
import { FONT_CATEGORY_LIST, type FontCategory, type FontPickerView } from '../../../shared/state/themes.ts';
import { send } from '../store.ts';
import './themes.css';

const capitalized = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function FontPicker({ picker, disabled = false }: { picker: FontPickerView; disabled?: boolean }) {
  const [query, setQuery] = useState(picker.query);
  const typed = useRef(new Set<string>(['']));
  // A query set from elsewhere (the self-test) shows; echoes of what was typed here never overwrite the field.
  useEffect(() => { if (!typed.current.has(picker.query)) setQuery(picker.query); }, [picker.query]);
  return (
    <div className="font-picker">
      <div className="row">
        <input type="search" className="font-picker-search" placeholder="Search Google Fonts" value={query} autoFocus aria-label="Search Google Fonts"
          onChange={(e) => { setQuery(e.target.value); typed.current.add(e.target.value); send({ type: 'fonts.picker.query', query: e.target.value }); }} />
        <select aria-label="Category" value={picker.category ?? ''}
          onChange={(e) => send({ type: 'fonts.picker.category', category: (e.target.value || null) as FontCategory | null })}>
          <option value="">All</option>
          {FONT_CATEGORY_LIST.map((c) => <option key={c} value={c}>{capitalized(c)}</option>)}
        </select>
      </div>
      {picker.error && <div className="font-picker-note">{picker.error}</div>}
      <div className="font-picker-list" role="listbox" aria-label="Fonts" aria-busy={picker.searching}>
        {picker.searching && picker.results.length === 0 && <div className="font-picker-empty">Searching…</div>}
        {!picker.searching && picker.results.length === 0 && !picker.error && <div className="font-picker-empty">No fonts match.</div>}
        {picker.results.map((f) => (
          <button key={f.id} type="button" role="option" aria-selected={f.id === picker.selectedId} disabled={disabled}
            className={`font-picker-item${f.id === picker.selectedId ? ' selected' : ''}`}
            onClick={() => send({ type: 'fonts.picker.pick', id: f.id })}>
            <span className="font-picker-family">{f.family}</span>
            <span className="font-picker-meta">{f.category} · {f.weights.length} weights{f.styles.includes('italic') ? ' · italic' : ''}</span>
            {f.id === picker.selectedId && <span className="font-picker-check">✓</span>}
          </button>
        ))}
      </div>
      <div className="font-picker-footnote">Embedded into the talk as woff2 (OFL or Apache licensed), so it looks the same everywhere.</div>
    </div>
  );
}
