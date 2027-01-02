// The inspector's building blocks (InspectorView.swift's controls): titled sections, label rows,
// hints, empty states, and fields that commit on Enter or when they lose focus and otherwise
// follow the model.
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { InspectorFormat } from '@sage/app-core/inspector';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { send } from '../store.ts';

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

/**
 * A number field that commits on Enter or blur; text that is not a number reverts. `normalize`
 * maps the typed number to what the edit writes, shown at once so a no-op edit never leaves stale text.
 */
export function NumberField({ label, value, id, normalize, onCommit }: { label: string; value: number; id: string; normalize?: (v: number) => number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(InspectorFormat.number(value));
  useEffect(() => setText(InspectorFormat.number(value)), [value]);
  const commit = () => {
    const parsed = InspectorFormat.parse(text);
    if (parsed === undefined) { setText(InspectorFormat.number(value)); return; }
    const v = normalize ? normalize(parsed) : parsed;
    if (normalize) setText(InspectorFormat.number(v));
    if (Math.abs(v - value) > 1e-9) onCommit(v);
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
