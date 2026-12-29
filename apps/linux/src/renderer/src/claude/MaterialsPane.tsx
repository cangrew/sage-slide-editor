// The Materials tab of the navigator (MaterialsView.swift): the folders and files talk.json lists
// under "materials", with a preview (Space, or the context menu) and drag into the Claude pane
// to attach a file to the next message.
import { useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { send, useAppState } from '../store.ts';
import type { MaterialEntryView } from '../../../shared/state/claude.ts';
import { MATERIAL_MIME } from './drag.ts';
import { Icon } from './Icon.tsx';
import { materialRows, type MaterialRow } from './material-tree.ts';
import { capitalized, fileIcon } from './pane-text.ts';
import './claude.css';

type ItemRow = Extract<MaterialRow, { kind: 'item' }>;
interface MenuAt { x: number; y: number; row: ItemRow }

export function MaterialsPane() {
  const entries = useAppState().claude.materials;
  if (entries.length === 0) {
    return (
      <div className="materials-empty" data-testid="materials">
        <div className="title">No materials</div>
        <div className="muted">List the paper, its PDF and the replication package under "materials" in talk.json (paths relative to the talk).</div>
      </div>
    );
  }
  return <MaterialsTree entries={entries} />;
}

function MaterialsTree({ entries }: { entries: readonly MaterialEntryView[] }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const rows = useMemo(() => materialRows(entries, open), [entries, open]);
  const items = rows.filter((r): r is ItemRow => r.kind === 'item');
  const current = items.find((r) => r.key === selected);
  const toggle = (path: string, on?: boolean) => {
    const next = new Set(open);
    if (on ?? !next.has(path)) next.add(path); else next.delete(path);
    setOpen(next);
  };
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('blur', close);
    return () => { window.removeEventListener('click', close); window.removeEventListener('blur', close); };
  }, [menu]);

  const onKey = (e: KeyboardEvent) => {
    const at = current ? items.indexOf(current) : -1;
    const move = (i: number) => { const r = items[Math.max(0, Math.min(items.length - 1, i))]; if (r) setSelected(r.key); };
    if (e.key === 'ArrowDown') move(at + 1);
    else if (e.key === 'ArrowUp') move(at < 0 ? 0 : at - 1);
    else if (e.key === 'ArrowRight' && current?.hasChildren) toggle(current.path, true);
    else if (e.key === 'ArrowLeft' && current?.hasChildren) toggle(current.path, false);
    else if (e.key === ' ' && current && !current.isDirectory) send({ type: 'materials.preview', path: current.path });
    else if (e.key === 'Enter' && current?.hasChildren) toggle(current.path);
    else return;
    e.preventDefault();
  };

  return (
    <div className="materials" data-testid="materials" role="tree" tabIndex={0} onKeyDown={onKey} aria-label="Materials">
      {rows.map((r) => (
        <RowView key={r.key} row={r} selected={r.key === selected} expanded={r.kind === 'item' && open.has(r.path)}
          onSelect={() => setSelected(r.key)} onToggle={toggle}
          onMenu={(e, row) => { e.preventDefault(); setSelected(row.key); setMenu({ x: e.clientX, y: e.clientY, row }); }} />
      ))}
      {menu && <ContextMenu at={menu} />}
    </div>
  );
}

interface RowProps {
  row: MaterialRow;
  selected: boolean;
  expanded: boolean;
  onSelect: () => void;
  onToggle: (path: string) => void;
  onMenu: (e: MouseEvent, row: ItemRow) => void;
}

function RowView({ row, selected, expanded, onSelect, onToggle, onMenu }: RowProps) {
  switch (row.kind) {
    case 'header': {
      const e = row.entry;
      return (
        <div className="mat-header" title={e.absolutePath}>
          <Icon name={e.isDirectory ? 'folder' : 'doc'} size={13} />
          <span className="mat-key">{capitalized(e.key)}</span>
          <span className="mat-path"><bdi dir="ltr">{e.path}</bdi></span>
        </div>
      );
    }
    case 'missing':
      return <div className="mat-missing"><Icon name="warning" size={12} />Not found: {row.path}</div>;
    case 'more':
      return <div className="mat-more">{row.count} more not shown</div>;
    case 'item':
      return (
        <div className={`mat-row${selected ? ' selected' : ''}`} role="treeitem" aria-selected={selected} aria-label={row.name}
          aria-expanded={row.hasChildren ? expanded : undefined} title={row.path} draggable
          style={{ paddingLeft: 8 + row.depth * 14 }}
          onClick={onSelect} onDoubleClick={() => (row.hasChildren ? onToggle(row.path) : send({ type: 'materials.preview', path: row.path }))}
          onContextMenu={(e) => onMenu(e, row)}
          onDragStart={(e) => {
            e.dataTransfer.setData(MATERIAL_MIME, row.path);
            e.dataTransfer.setData('text/plain', row.path);
            e.dataTransfer.effectAllowed = 'copy';
          }}>
          <span className={`disclosure${row.hasChildren ? '' : ' none'}`}
            onClick={(e) => { e.stopPropagation(); if (row.hasChildren) onToggle(row.path); }}>
            {row.hasChildren && <Icon name="chevron" size={9} className={`chev${expanded ? ' open' : ''}`} />}
          </span>
          <Icon name={fileIcon(row.name, row.isDirectory)} size={14} className={`file-icon ${fileIcon(row.name, row.isDirectory)}`} />
          <span className="mat-name">{row.name}</span>
          {row.note && <span className="mat-note">{row.note}</span>}
        </div>
      );
  }
}

function ContextMenu({ at }: { at: MenuAt }) {
  const { row } = at;
  return (
    <div className="popup-menu context" role="menu" style={{ left: at.x, top: at.y }}>
      {!row.isDirectory && <button type="button" role="menuitem" onClick={() => send({ type: 'materials.preview', path: row.path })}>Preview</button>}
      <button type="button" role="menuitem" onClick={() => send({ type: 'claude.attach', paths: [row.path] })}>Attach to Message</button>
      <button type="button" role="menuitem" onClick={() => send({ type: 'materials.reveal', path: row.path })}>Show in File Manager</button>
      <button type="button" role="menuitem" onClick={() => send({ type: 'materials.open', path: row.path })}>Open</button>
    </div>
  );
}
