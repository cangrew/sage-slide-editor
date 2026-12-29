// The Themes window (ThemesView.swift): the library as an adaptive card grid; click selects,
// double-click applies, right-click has the actions; the selected theme's detail on the right;
// Save Current Talk's Theme and Import in the header; status, errors and progress in the footer.
import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import type { ThemeCardView, ThemesState } from '../../../shared/state/themes.ts';
import { send, useAppState } from '../store.ts';
import { ThemeCard } from './ThemeCard.tsx';
import { ThemeDetail } from './ThemeDetail.tsx';
import { ThemeEditor } from './ThemeEditor.tsx';
import { ContextMenu, Sheet, type MenuItem } from './Sheet.tsx';
import './themes.css';

export function ThemesWindow() {
  const themes = useAppState().themes;
  const [menu, setMenu] = useState<{ x: number; y: number; card: ThemeCardView } | null>(null);
  const [naming, setNaming] = useState(false);
  const closeMenu = useCallback(() => setMenu(null), []);
  useEffect(() => { send({ type: 'themes.reload' }); }, []);
  const open = (e: MouseEvent, card: ThemeCardView) => {
    e.preventDefault();
    send({ type: 'themes.select', id: card.id });
    setMenu({ x: e.clientX, y: e.clientY, card });
  };
  return (
    <div className="themes-window">
      <div className="themes-main">
        <header className="themes-header">
          <h1>Themes</h1>
          <span className="theme-spacer" />
          <button type="button" disabled={!themes.canUseTalk || themes.busy} title="Make a library theme from the open talk's colors and fonts"
            onClick={() => setNaming(true)}>Save Current Talk's Theme…</button>
          <button type="button" onClick={() => send({ type: 'themes.import' })}>Import…</button>
        </header>
        <div className="themes-grid" role="listbox" aria-label="Themes">
          {themes.entries.map((c) => (
            <ThemeCard key={c.id} card={c} selected={c.id === themes.selectedId} applied={c.id === themes.appliedId}
              onClick={() => send({ type: 'themes.select', id: c.id })}
              onDoubleClick={() => send({ type: 'theme.apply', id: c.id })}
              onContextMenu={(e) => open(e, c)} />
          ))}
        </div>
        <Footer themes={themes} />
      </div>
      <ThemeDetail themes={themes} />
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.card, themes.canUseTalk)} onClose={closeMenu} />}
      {naming && <NameSheet onDone={() => setNaming(false)} />}
      {themes.editor && <ThemeEditor editor={themes.editor} picker={themes.picker} canUseTalk={themes.canUseTalk} error={themes.error} />}
    </div>
  );
}

function menuItems(c: ThemeCardView, canUseTalk: boolean): MenuItem[] {
  return [
    { label: 'Apply to Talk', disabled: !canUseTalk, onSelect: () => send({ type: 'theme.apply', id: c.id }) },
    { label: c.builtin ? 'Duplicate and Edit…' : 'Edit…', onSelect: () => send({ type: 'theme.edit', id: c.id }) },
    { label: 'Duplicate', onSelect: () => send({ type: 'theme.duplicate', id: c.id }) },
    { label: 'Export…', onSelect: () => send({ type: 'theme.export', id: c.id }) },
    { label: 'Show in File Manager', onSelect: () => send({ type: 'theme.reveal', id: c.id }) },
    ...(c.builtin ? [] : [{ label: 'Delete…', danger: true, separated: true, onSelect: () => send({ type: 'theme.delete', id: c.id }) }]),
  ];
}

function Footer({ themes }: { themes: ThemesState }) {
  if (!themes.busy && !themes.error && !themes.status) return null;
  return (
    <footer className="themes-footer" aria-live="polite" data-testid="themes.status">
      {themes.busy && <span className="theme-spinner" aria-label="Working" />}
      {themes.error ? <span className="theme-error-text">⚠ {themes.error}</span> : <span className="theme-status-text">{themes.status}</span>}
    </footer>
  );
}

/** "Save the talk's theme": a name for the open talk's look as a library theme. */
function NameSheet({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const save = () => { send({ type: 'theme.extract', name }); onDone(); };
  return (
    <Sheet label="Save the talk's theme" onCancel={onDone} className="theme-name-sheet">
      <h2>Save the talk's theme</h2>
      <p>The open talk's colors and fonts become a theme in your library.</p>
      <input autoFocus placeholder="Name" aria-label="Name" value={name} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
      <div className="theme-sheet-footer">
        <span className="theme-spacer" />
        <button type="button" onClick={onDone}>Cancel</button>
        <button type="button" className="primary" onClick={save}>Save</button>
      </div>
    </Sheet>
  );
}
