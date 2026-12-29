// The theme editor sheet (ThemeEditor.swift): name and description, a colour well per role for
// the slides and the dark passage (opacity for lines and panels), a live preview with contrast
// warnings, the three font roles, and the type scale. Save writes it through theme.save.
import { useEffect, useState } from 'react';
import { CSSColor } from '@sage/app-core/css-color';
import {
  FONT_PRESETS, HEADING_WEIGHTS, TRACKING_MAX, type ColorRole, type FontPickerView, type FontRole, type FontRoleName,
  type ThemeEditorView, type ThemeSide, type TypeScale,
} from '../../../shared/state/themes.ts';
import { send } from '../store.ts';
import { FontPicker } from './FontPicker.tsx';
import { ThemeSwatch } from './ThemeCard.tsx';
import { Sheet } from './Sheet.tsx';
import { useThemeFonts } from './theme-fonts.ts';
import { fontSourceLine, opacityOf, withAlpha, withHex } from './editor-format.ts';

const COLOR_ROLES: readonly [ColorRole, string][] = [
  ['bg', 'Background'], ['ink', 'Text'], ['ink2', 'Secondary text'], ['ink3', 'Captions'], ['line', 'Lines'],
  ['panel', 'Panels'], ['accent1', 'Accent'], ['accent2', 'Accent 2'], ['accent3', 'Accent 3'],
];
const FONT_ROLES: readonly [FontRoleName, string][] = [['display', 'Headings'], ['body', 'Text'], ['mono', 'Code']];
const SIZES: readonly (readonly [keyof TypeScale, string][])[] = [
  [['xl', 'Title'], ['l', 'Large'], ['m', 'Medium'], ['s', 'Small']],
  [['sub', 'Subtitle'], ['cap', 'Caption'], ['eyebrow', 'Eyebrow']],
];

interface Props { editor: ThemeEditorView; picker: FontPickerView | null; canUseTalk: boolean; error: string | null }

export function ThemeEditor({ editor, picker, canUseTalk, error }: Props) {
  useThemeFonts(editor.faces);
  const [name, setName] = useState(editor.name);
  const [description, setDescription] = useState(editor.description);
  useEffect(() => { setName(editor.name); setDescription(editor.description); }, [editor.entryId]); // a new sheet
  const close = () => send({ type: 'theme.editor.close' });
  const canSave = !editor.saving && name.trim() !== '' && canUseTalk;
  return (
    <Sheet label="Edit Theme" onCancel={close} className="theme-editor">
      <div className="theme-editor-body">
        <section className="theme-form-section">
          <label className="theme-field"><span>Name</span>
            <input value={name} onChange={(e) => { setName(e.target.value); send({ type: 'theme.editor.set', name: e.target.value }); }} /></label>
          <label className="theme-field"><span>Description</span>
            <textarea rows={2} value={description} onChange={(e) => { setDescription(e.target.value); send({ type: 'theme.editor.set', description: e.target.value }); }} /></label>
        </section>
        <section className="theme-form-section">
          <h3>Colors</h3>
          <div className="theme-color-grid">
            <span /><span className="theme-col-head">Slides</span><span className="theme-col-head">Dark passage</span>
            {COLOR_ROLES.map(([role, title]) => (
              <ColorRow key={role} role={role} title={title} light={editor.colors.light[role]} dark={editor.colors.dark[role]} />
            ))}
          </div>
          <ThemeSwatch swatch={editor.swatch} height={90} />
          {editor.warnings.map((w) => <div key={w} className="theme-warning">⚠ {w}</div>)}
        </section>
        <section className="theme-form-section">
          <h3>Fonts</h3>
          {FONT_ROLES.map(([role, title]) => (
            <FontRow key={role} role={role} title={title} font={editor.fonts[role]} picker={picker?.owner === role ? picker : null} />
          ))}
        </section>
        <TypeSection type={editor.type} />
      </div>
      <div className="theme-sheet-footer">
        {error && <span className="theme-error-text">{error}</span>}
        <span className="theme-spacer" />
        <button type="button" onClick={close}>Cancel</button>
        <button type="button" className="primary" disabled={!canSave} onClick={() => send({ type: 'theme.editor.save' })}
          title={canUseTalk ? 'Save the theme (downloads its fonts)' : 'Open a talk to save themes'}>{editor.saving ? 'Saving…' : 'Save'}</button>
      </div>
    </Sheet>
  );
}

function ColorRow({ role, title, light, dark }: { role: ColorRole; title: string; light: string; dark: string }) {
  return (
    <>
      <span>{title}</span>
      <ColorWell role={role} side="light" css={light} />
      <ColorWell role={role} side="dark" css={dark} />
    </>
  );
}

function ColorWell({ role, side, css }: { role: ColorRole; side: ThemeSide; css: string }) {
  const c = CSSColor.parse(css);
  const hex = c ? new CSSColor(c.red, c.green, c.blue).css : '#808080';
  const opacity = role === 'line' || role === 'panel';
  const set = (value: string) => send({ type: 'theme.editor.color', role, side, css: value });
  return (
    <span className="theme-well" title={css}>
      <input type="color" aria-label={`${role} (${side === 'light' ? 'slides' : 'dark passage'})`} value={hex} onChange={(e) => set(withHex(css, e.target.value))} />
      {opacity && (
        <input type="range" min={0} max={1} step={0.01} aria-label="Opacity" title={`Opacity ${Math.round(opacityOf(css) * 100)}%`}
          value={opacityOf(css)} onChange={(e) => set(withAlpha(css, Number(e.target.value)))} />
      )}
    </span>
  );
}

function FontRow({ role, title, font, picker }: { role: FontRoleName; title: string; font: FontRole; picker: FontPickerView | null }) {
  const [menu, setMenu] = useState(false);
  return (
    <div className="theme-font-row">
      <span className="theme-font-role">{title}</span>
      <span className="theme-font-family" style={{ fontFamily: `"${font.family}", ${font.fallback}` }}>{font.family}</span>
      <span className="theme-font-source">{fontSourceLine(font)}</span>
      <span className="theme-spacer" />
      <span className="theme-menu-anchor">
        <button type="button" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>Change ▾</button>
        {menu && (
          <div className="theme-menu inline" role="menu" onMouseLeave={() => setMenu(false)}>
            <button type="button" role="menuitem" onClick={() => { setMenu(false); send({ type: 'fonts.picker.open', owner: role }); }}>Google Font…</button>
            <div className="theme-menu-sep" role="separator" />
            {FONT_PRESETS[role].map((p, index) => (
              <button key={p.family} type="button" role="menuitem" onClick={() => { setMenu(false); send({ type: 'theme.editor.preset', role, index }); }}>{p.family}</button>
            ))}
          </div>
        )}
      </span>
      {picker && (
        <div className="theme-popover">
          <FontPicker picker={picker} />
          <div className="row end"><button type="button" onClick={() => send({ type: 'fonts.picker.close' })}>Done</button></div>
        </div>
      )}
    </div>
  );
}

function TypeSection({ type }: { type: TypeScale }) {
  const set = (scale: Partial<TypeScale>) => send({ type: 'theme.editor.type', scale });
  return (
    <section className="theme-form-section">
      <h3>Type</h3>
      {SIZES.map((row, i) => (
        <div key={i} className="row theme-size-row">
          {row.map(([key, title]) => <SizeField key={key} title={title} value={type[key]} onCommit={(v) => set({ [key]: v })} />)}
        </div>
      ))}
      <label className="theme-field inline"><span>Heading weight</span>
        <select value={type.headingWeight} onChange={(e) => set({ headingWeight: Number(e.target.value) })}>
          {HEADING_WEIGHTS.map((w) => <option key={w} value={w}>{w}</option>)}
        </select>
      </label>
      <label className="theme-field inline"><span>Heading tightness</span>
        <input type="range" min={0} max={TRACKING_MAX} step={0.1} value={type.headingTracking} onChange={(e) => set({ headingTracking: Number(e.target.value) })} />
        <span className="theme-number">{type.headingTracking.toFixed(1)}</span>
      </label>
      <button type="button" onClick={() => send({ type: 'theme.editor.resetType' })}>Reset to SAGE sizes</button>
    </section>
  );
}

/** A size in px, committed on Enter or when the field loses focus (the main process clamps it to 8...400). */
function SizeField({ title, value, onCommit }: { title: string; value: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const v = Number(text);
    if (text.trim() !== '' && Number.isFinite(v)) onCommit(v);
    else setText(String(value));
  };
  return (
    <label className="theme-size">
      <span>{title}</span>
      <input type="number" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
    </label>
  );
}
