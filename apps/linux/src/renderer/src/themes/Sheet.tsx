// A modal sheet over a window (SwiftUI's .sheet / .alert): a dimmed backdrop, Esc cancels.
import { useEffect, type ReactNode } from 'react';
import { useModalFocus } from '../publish/Sheet.tsx';
import './themes.css';

export function Sheet({ label, onCancel, children, className = '' }: { label: string; onCancel: () => void; children: ReactNode; className?: string }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onCancel(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onCancel]);
  const ref = useModalFocus();
  return (
    <div className="theme-sheet-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div ref={ref} tabIndex={-1} className={`theme-sheet ${className}`} role="dialog" aria-modal="true" aria-label={label}
        onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); }}>{children}</div>
    </div>
  );
}

export interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** A separator above this item. */
  separated?: boolean;
}

/** A context menu at a point (the card's right-click menu). */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: readonly MenuItem[]; onClose: () => void }) {
  useEffect(() => {
    const close = () => onClose();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('blur', close); window.removeEventListener('keydown', key); };
  }, [onClose]);
  const left = Math.min(x, window.innerWidth - 230), top = Math.min(y, window.innerHeight - items.length * 28 - 16);
  return (
    <div className="theme-menu" role="menu" style={{ left, top }} onMouseDown={(e) => e.stopPropagation()}>
      {items.map((it) => (
        <div key={it.label}>
          {it.separated && <div className="theme-menu-sep" role="separator" />}
          <button type="button" role="menuitem" className={it.danger ? 'danger' : ''} disabled={it.disabled}
            onClick={() => { onClose(); it.onSelect(); }}>{it.label}</button>
        </div>
      ))}
    </div>
  );
}
