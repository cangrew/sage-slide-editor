// A modal sheet over the talk window (the Mac's .sheet): Escape cancels, and keys typed in it
// never reach the canvas behind it.
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import './publish.css';

export interface SheetProps {
  label: string;
  width: number;
  height?: number;
  onCancel?: () => void;
  children: ReactNode;
  id?: string;
}

export function Sheet({ label, width, height, onCancel, children, id }: SheetProps) {
  const keys = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape' && onCancel) { e.preventDefault(); onCancel(); }
  };
  const ref = useModalFocus();
  return (
    <div className="sheet-backdrop">
      <div ref={ref} tabIndex={-1} className="sheet" role="dialog" aria-modal="true" aria-label={label} data-id={id}
        style={{ width, ...(height ? { height } : {}) }} onKeyDown={keys}>
        {children}
      </div>
    </div>
  );
}

export type NoteTone = 'ok' | 'warn' | 'error' | 'muted';

/** A status line with its icon (a Label with an SF Symbol on the Mac). */
export function Note({ tone, icon, children, id }: { tone: NoteTone; icon: string; children: ReactNode; id?: string }) {
  return (
    <div className={`note note-${tone}`} data-id={id}>
      <span className="note-icon" aria-hidden="true">{icon}</span>
      <span className="note-text">{children}</span>
    </div>
  );
}

/** Takes the focus into a modal when it opens (its first field, else the dialog) and gives it back on close. */
export function useModalFocus() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>('input, textarea, select, button:not([disabled])');
    (first ?? el)?.focus();
    return () => { before?.focus(); };
  }, []);
  return ref;
}
