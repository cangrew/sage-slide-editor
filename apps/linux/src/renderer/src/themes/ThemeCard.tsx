// A theme card (ThemeCard and ThemeSwatch in ThemesView.swift): the slides and dark-passage
// swatches side by side, the name with its badges, and the font line.
import type { MouseEvent } from 'react';
import type { SwatchColors, SwatchView, ThemeCardView } from '../../../shared/state/themes.ts';
import { useThemeFonts } from './theme-fonts.ts';
import './themes.css';

/** Half a card: the background, "Aa" in the display font, a label in the body font, the accents. */
function Half({ c, label, swatch }: { c: SwatchColors; label: string; swatch: SwatchView }) {
  return (
    <div className="theme-swatch-half" style={{ background: c.bg }}>
      <div className="theme-aa" style={{ color: c.ink, fontFamily: swatch.display }}>Aa</div>
      <div className="theme-swatch-label" style={{ color: c.ink2, fontFamily: swatch.body }}>{label}</div>
      <div className="theme-swatch-foot">
        {c.accents.map((a, i) => <span key={i} className="theme-dot" style={{ background: a }} />)}
        <span className="theme-swatch-spacer" />
        <span className="theme-caption-bar" style={{ background: c.ink3 }} />
      </div>
    </div>
  );
}

export function ThemeSwatch({ swatch, height = 96 }: { swatch: SwatchView; height?: number }) {
  return (
    <div className="theme-swatch" style={{ height }}>
      <Half c={swatch.light} label="Slides" swatch={swatch} />
      <Half c={swatch.dark} label="Dark passage" swatch={swatch} />
    </div>
  );
}

interface CardProps {
  card: ThemeCardView;
  selected?: boolean;
  applied?: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
  onContextMenu?: (e: MouseEvent) => void;
}

export function ThemeCard({ card, selected = false, applied = false, onClick, onDoubleClick, onContextMenu }: CardProps) {
  useThemeFonts(card.faces);
  return (
    <div className={`theme-card${selected ? ' selected' : ''}`} data-id={card.id} role="button" tabIndex={0} aria-pressed={selected}
      onClick={onClick} onDoubleClick={onDoubleClick} onContextMenu={onContextMenu}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onDoubleClick?.(); } else if (e.key === ' ') { e.preventDefault(); onClick?.(); } }}>
      <ThemeSwatch swatch={card.swatch} />
      <div className="theme-card-title">
        <span className="theme-card-name">{card.name}</span>
        {card.builtin && <span className="theme-badge">Built-in</span>}
        {applied && <span className="theme-applied" title="Applied to the talk" aria-label="Applied to the talk">✓</span>}
      </div>
      <div className="theme-card-fonts">{card.fontsLine}</div>
    </div>
  );
}
