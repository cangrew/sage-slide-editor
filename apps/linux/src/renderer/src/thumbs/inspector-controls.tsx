// The inspector's building blocks (InspectorView.swift's controls): titled sections, label rows,
// hints, empty states, and fields that commit on Enter or when they lose focus and otherwise
// follow the model.
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { InspectorFormat } from '@sage/app-core/inspector';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { send } from '../store.ts';
import { numberToCommit } from './inspector-model.ts';

export const applyEdit = (op: EditOp): void => send({ type: 'edit.apply', op });

export function Hint({ children }: { children: ReactNode }) {
  return <p className="insp-hint">{children}</p>;
}

/** A titled group: a header (title, optional detail such as the beat id) over a card of rows. */
export function Section({ title, detail, children }: { title: string; detail?: string; children: ReactNode }) {
  return (
    <section className="insp-section">
      <header>
        <span className="insp-title">{title}</span>
        {detail && <span className="insp-detail" title={detail}>{detail}</span>}
      </header>
      <div className="insp-card">{children}</div>
    </section>
  );
}

/** A row with a fixed-width label column, so fields line up across a section. */
export function Row({ label, children, disabled }: { label: string; children: ReactNode; disabled?: boolean }) {
  return (
    <div className="insp-row">
      <span className="insp-label">{label}</span>
      <fieldset className="insp-row-body" disabled={disabled}>{children}</fieldset>
    </div>
  );
}

/** The empty state of a tab: a title and a short explanation, centred. */
export function EmptyHint({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="insp-empty">
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}

const onEnter = (commit: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key === 'Enter') { e.preventDefault(); commit(); }
};

/** What a number field's text means against its value: a new number, no change, or not a number.
 *  The untouched text is no change even when the formatting rounded the value (0.125 shows "0.13"). */
export function readNumberEdit(text: string, value: number): number | 'unchanged' | 'invalid' {
  if (text === InspectorFormat.number(value)) return 'unchanged';
  const v = InspectorFormat.parse(text);
  if (v === undefined) return 'invalid';
  return Math.abs(v - value) > 1e-9 ? v : 'unchanged';
}

/** A number field that commits on Enter or blur; a null value shows empty, and text below `min`
 *  or not a number reverts. The untouched text is no change even when the formatting rounded. */
export function NumberField({ label, value, id, min, onCommit }: { label: string; value: number | null; id: string; min?: number; onCommit: (v: number) => void }) {
  const shown = value === null ? '' : InspectorFormat.number(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    if (text === shown) return;
    const v = numberToCommit(text, value, min);
    if (v === undefined) setText(shown); else onCommit(v);
  };
  return (
    <span className="insp-number">
      <input type="text" inputMode="decimal" value={text} aria-label={label} data-id={`inspector.${id}`}
        onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={onEnter(commit)} />
      <span className="insp-unit">{label}</span>
    </span>
  );
}

/** A text field that commits on Enter or blur (multi-line with `multiline`, where Shift+Enter adds a line). */
export function TextCommitField({ title, value, id, multiline, onCommit }: { title: string; value: string; id: string; multiline?: boolean; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => { if (text !== value) onCommit(text); };
  return (
    <label className="insp-field">
      <span className="insp-label">{title}</span>
      {multiline
        ? <textarea rows={3} value={text} data-id={`inspector.${id}`} onChange={(e) => setText(e.target.value)} onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(); } }} />
        : <input type="text" value={text} data-id={`inspector.${id}`} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={onEnter(commit)} />}
    </label>
  );
}

/** A switch (the Mac's small toggles). */
export function Switch({ label, on, id, onChange }: { label: string; on: boolean; id: string; onChange: (on: boolean) => void }) {
  return (
    <label className="insp-switch">
      <input type="checkbox" role="switch" checked={on} data-id={`inspector.${id}`} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
