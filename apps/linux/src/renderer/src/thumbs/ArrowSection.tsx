// The Object tab's Arrow section, for an x-arrow: its head, thickness and colour, each one edit
// (setArrow for head and thickness, setStyle color for the colour). A hand-edited arrow is read-only.
import { useEffect, useRef, useState } from 'react';
import type { CanvasObject } from '@sage/app-core/inspector-canvas';
import { useAppState } from '../store.ts';
import { applyEdit, Hint, NumberField, Row, Section } from './inspector-controls.tsx';
import { ARROW_HEADS, ARROW_WIDTH, THEME_TOKENS, arrowColorCommit, arrowColorOp, arrowCurrent, arrowHeadOp, arrowValues, arrowWidthOp, tokenOf } from './inspector-model.ts';

const HEAD_LABEL = { none: 'None', end: 'End', both: 'Both' } as const;
const HEX = /^#[0-9a-f]{6}$/i;

export const isArrow = (o: CanvasObject): boolean => (o.cls ?? '').split(/\s+/).includes('x-arrow');

export function ArrowSection({ o }: { o: CanvasObject }) {
  const element = useAppState().editing.element;
  if (!element) return null;
  const read = arrowValues(element.html);
  // While talk.element catches up with a move, the controls wait rather than send old endpoints.
  const v = read && arrowCurrent(read, o) ? read : null;
  const token = read ? tokenOf(read.color)?.name : undefined;
  // A theme colour shows in the picker as the canvas computed it.
  const shown = [read?.color, o.text?.color].find((c) => c !== undefined && HEX.test(c)) ?? '#ffffff';
  return (
    <Section title="Arrow">
      <Row label="Head" disabled={!v}>
        <span className="insp-segmented" role="radiogroup" aria-label="Arrow head">
          {ARROW_HEADS.map((h) => (
            <button key={h} type="button" role="radio" aria-checked={read?.head === h} className={read?.head === h ? 'on' : ''}
              onClick={() => v && applyEdit(arrowHeadOp(o.id, v, h))}>{HEAD_LABEL[h]}</button>
          ))}
        </span>
      </Row>
      <Row label="Thickness" disabled={!v}>
        <NumberField label="px" value={read?.width ?? 0} id="arrow-width" min={ARROW_WIDTH.min} max={ARROW_WIDTH.max} onCommit={(w) => {
          const op = v && arrowWidthOp(o.id, v, w);
          if (op) applyEdit(op);
        }} />
      </Row>
      <Row label="Colour" disabled={!read}>
        <span className="insp-toggles">
          {THEME_TOKENS.map((t) => (
            <button key={t.name} type="button" className={token === t.name ? 'on' : ''} title={`Theme colour ${t.name}`}
              aria-pressed={token === t.name} onClick={() => applyEdit(arrowColorOp(o.id, t.value))}>{t.name.slice(2)}</button>
          ))}
        </span>
        <ColorPicker value={shown} onCommit={(c) => {
          const op = read && arrowColorCommit(o.id, read.color, c);
          if (op) applyEdit(op);
        }} />
      </Row>
      {!read && <Hint>This arrow was edited by hand, so it is read-only here; edit its markup instead.</Hint>}
    </Section>
  );
}

/**
 * A colour input that follows the drag in local state and commits once, on the native change
 * event (React's onChange fires on every input event while the user drags).
 */
function ColorPicker({ value, onCommit }: { value: string; onCommit: (c: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const ref = useRef<HTMLInputElement>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  const shownRef = useRef(value);
  shownRef.current = value;
  useEffect(() => {
    const input = ref.current;
    if (!input) return undefined;
    // The draft goes back to the arrow's colour; an applied pick brings the new one with the refresh.
    const onChange = (): void => { commit.current(input.value); setDraft(shownRef.current); };
    input.addEventListener('change', onChange);
    return () => input.removeEventListener('change', onChange);
  }, []);
  return <input ref={ref} type="color" title="Arrow colour" aria-label="Arrow colour" value={draft}
    onChange={(e) => setDraft(e.target.value)} />;
}
