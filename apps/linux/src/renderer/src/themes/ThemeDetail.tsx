// The selected theme (ThemeDetail in ThemesView.swift): its card, description and fonts, Apply
// to Talk, Edit (Duplicate and Edit for built-ins), Duplicate, Export and Delete.
import type { ThemeCardView, ThemesState } from '../../../shared/state/themes.ts';
import { send } from '../store.ts';
import { ThemeCard } from './ThemeCard.tsx';
import { fontDetailLine } from './editor-format.ts';

export function ThemeDetail({ themes }: { themes: ThemesState }) {
  const e: ThemeCardView | undefined = themes.entries.find((x) => x.id === themes.selectedId);
  if (!e) return <aside className="theme-detail empty">No theme selected</aside>;
  return (
    <aside className="theme-detail" aria-label="Selected theme">
      <ThemeCard card={e} />
      {e.description && <p className="theme-detail-description">{e.description}</p>}
      <dl className="theme-detail-fonts">
        <dt>Headings</dt><dd>{fontDetailLine(e.fonts.display)}</dd>
        <dt>Text</dt><dd>{fontDetailLine(e.fonts.body)}</dd>
        <dt>Code</dt><dd>{fontDetailLine(e.fonts.mono)}</dd>
      </dl>
      <button type="button" className="primary large" data-testid="themes.apply" disabled={!themes.canUseTalk || themes.busy}
        onClick={() => send({ type: 'theme.apply', id: e.id })}>Apply to Talk</button>
      {!themes.canUseTalk && <div className="theme-hint">Open a talk to apply a theme.</div>}
      <div className="row">
        <button type="button" onClick={() => send({ type: 'theme.edit', id: e.id })}>{e.builtin ? 'Duplicate and Edit…' : 'Edit…'}</button>
        <button type="button" onClick={() => send({ type: 'theme.duplicate', id: e.id })}>Duplicate</button>
      </div>
      <div className="row">
        <button type="button" onClick={() => send({ type: 'theme.export', id: e.id })}>Export…</button>
        <button type="button" onClick={() => send({ type: 'theme.reveal', id: e.id })}>Show in File Manager</button>
      </div>
      {!e.builtin && (
        <div className="row"><button type="button" className="danger" onClick={() => send({ type: 'theme.delete', id: e.id })}>Delete…</button></div>
      )}
    </aside>
  );
}
