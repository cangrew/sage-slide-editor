// The theme library, theme editor and font picker (Phase 7).
// Over the talk window: the format bar's font picker (ElementFontSheet in
// TalkWindowModel+Themes.swift). A pick is embedded into the talk, then set on the object.
import { useAppState, send } from '../store.ts';
import { FontPicker } from './FontPicker.tsx';
import { Sheet } from './Sheet.tsx';
import './themes.css';

export function ThemesOverlays() {
  const picker = useAppState().themes.picker;
  if (!picker || picker.owner !== 'element') return null;
  const cancel = () => send({ type: 'fonts.picker.close' });
  return (
    <Sheet label="Font" onCancel={cancel} className="element-font-sheet">
      <h2>Font for #{picker.target ?? ''}</h2>
      {picker.embedded.length > 0 && (
        <div className="element-font-embedded">
          <span className="theme-hint">In this talk:</span>
          {picker.embedded.map((f) => (
            <button key={f.id} type="button" disabled={picker.busy} onClick={() => send({ type: 'fonts.picker.pick', id: f.id })}>{f.family}</button>
          ))}
        </div>
      )}
      <FontPicker picker={picker} disabled={picker.busy} />
      <div className="theme-sheet-footer">
        {picker.busy && <><span className="theme-spinner" aria-label="Working" /><span className="theme-hint">Embedding…</span></>}
        {picker.pickError && <span className="theme-error-text">{picker.pickError}</span>}
        <span className="theme-spacer" />
        <button type="button" onClick={cancel}>Cancel</button>
      </div>
    </Sheet>
  );
}
