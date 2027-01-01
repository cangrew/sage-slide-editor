// The Object tab's Fill & Border section: theme swatches and a colour for the fill, the border's
// width, style and colour, the corner radius and the opacity. It edits `ids` through onCommit, so
// the same section serves one element now and a multi-selection later.
import { useEffect, useRef, useState } from 'react';
import { Hint, NumberField, Row, Section } from './inspector-controls.tsx';
import { BORDER_STYLES, THEME_TOKENS, withVisibleBorder, type BorderStyle, type FillBorder, type ThemeToken } from './inspector-model.ts';

/** How long a dragged colour or slider rests before it commits, so a drag is one undo step. */
const DEBOUNCE_MS = 300;
const HEX = /^#[0-9a-f]{6}$/i;
const OPACITY_REASON = 'Starts hidden until its entrance (data-a): give it an entrance build step to set opacity.';

export interface FillBorderSectionProps {
  ids: readonly string[];
  values: FillBorder;
  /** Whether an inline opacity is safe (inspector-model opacityAllowed). */
  opacityAllowed: boolean;
  /** The token the inline fill names (inspector-model inlineFillToken); the canvas only reports computed colours. */
  activeToken?: ThemeToken;
  onCommit: (change: Partial<FillBorder>) => void;
}

/** A commit that waits until calls stop for DEBOUNCE_MS; a pending one fires on unmount. */
function useDebounced<T>(commit: (v: T) => void): (v: T) => void {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pending = useRef<(() => void) | null>(null);
  const flush = () => { clearTimeout(timer.current); const fire = pending.current; pending.current = null; fire?.(); };
  useEffect(() => flush, []);
  return (v: T) => {
    clearTimeout(timer.current);
    pending.current = () => commit(v);
    timer.current = setTimeout(flush, DEBOUNCE_MS);
  };
}

function ColorInput({ label, value, id, onCommit }: { label: string; value: string | null; id: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value ?? '');
  useEffect(() => setDraft(value ?? ''), [value]);
  const commit = useDebounced(onCommit);
  return (
    <input type="color" title={label} aria-label={label} data-id={`inspector.${id}`} value={HEX.test(draft) ? draft : '#ffffff'}
      onChange={(e) => { setDraft(e.target.value); commit(e.target.value); }} />
  );
}

function OpacitySlider({ value, allowed, onCommit }: { value: number; allowed: boolean; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = useDebounced(onCommit);
  return (
    <>
      <Row label="Opacity" disabled={!allowed}>
        <input type="range" className="insp-slider" min={0} max={1} step={0.01} value={draft} aria-label="Opacity" data-id="inspector.opacity"
          onChange={(e) => { const v = Number(e.target.value); setDraft(v); commit(v); }} />
        <span className="insp-unit">{Math.round(draft * 100)}%</span>
      </Row>
      {!allowed && <Hint>{OPACITY_REASON}</Hint>}
    </>
  );
}

export function FillBorderSection({ ids, values, opacityAllowed, activeToken: token, onCommit }: FillBorderSectionProps) {
  const border = (change: Partial<FillBorder>) => onCommit(withVisibleBorder(values, change));
  const many = ids.length > 1;
  return (
    <Section title="Fill & Border" detail={many ? `${ids.length} objects` : undefined}>
      <Row label="Fill">
        <span className="insp-swatches" role="radiogroup" aria-label="Theme colours">
          {THEME_TOKENS.map((t) => (
            <button key={t.name} type="button" role="radio" aria-checked={token?.name === t.name} title={t.name}
              className={token?.name === t.name ? 'on' : ''} onClick={() => onCommit({ fill: t.value })}>{t.name.slice(2)}</button>
          ))}
        </span>
        <ColorInput label="Fill colour" value={values.fill} id="fill" onCommit={(v) => onCommit({ fill: v })} />
        <button type="button" title="Clear the inline fill" onClick={() => onCommit({ fill: null })}>None</button>
      </Row>
      <Row label="Border">
        <NumberField label="px" value={values.borderWidth ?? 0} id="border-width" onCommit={(v) => border({ borderWidth: v })} />
        <select aria-label="Border style" data-id="inspector.border-style" value={values.borderStyle ?? 'none'}
          onChange={(e) => onCommit({ borderStyle: e.target.value as BorderStyle })}>
          {BORDER_STYLES.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <ColorInput label="Border colour" value={values.borderColor} id="border-color" onCommit={(v) => border({ borderColor: v })} />
      </Row>
      <Row label="Radius">
        <NumberField label="px" value={values.radius ?? 0} id="radius" onCommit={(v) => onCommit({ radius: v })} />
      </Row>
      <OpacitySlider value={values.opacity ?? 1} allowed={opacityAllowed} onCommit={(v) => onCommit({ opacity: v })} />
    </Section>
  );
}
