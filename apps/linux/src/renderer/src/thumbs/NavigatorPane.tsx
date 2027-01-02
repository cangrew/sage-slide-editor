// The Beats tab of the navigator (NavigatorView.swift): holds grouped by chapter under
// collapsible headers, dark chapters tinted, backups last, a thumbnail per hold. The list
// follows the canvas's hold unless that hold's chapter is collapsed; ↑ and ↓ move through the
// visible holds; the context menu is the beat menu.
import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { navigatorSections, sectionContaining, visibleHolds, type NavigatorSection } from '@sage/app-core/navigator';
import { send, useAppState } from '../store.ts';
import { ChevronIcon, MoonIcon, TrayIcon } from './icons.tsx';
import { HoldRow, holdRowId } from './HoldRow.tsx';
import { beatChange, claudeBeats } from './inspector-model.ts';
import './thumbs.css';

export function NavigatorPane() {
  const s = useAppState();
  const { holds, chapters } = s.document;
  const sections = useMemo(() => navigatorSections(holds, chapters), [holds, chapters]);
  const collapsed = useMemo(() => new Set(s.thumbs.collapsed), [s.thumbs.collapsed]);
  const selected = s.playback.selectedHold;
  const changed = useMemo(() => new Set(s.editing.changedBeats), [s.editing.changedBeats]);
  const claude = useMemo(() => claudeBeats(s.claude.lastTurn, s.thumbs.spine), [s.claude.lastTurn, s.thumbs.spine]);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selected === null) return;
    const section = sectionContaining(selected, sections);
    if (section !== undefined && collapsed.has(section)) return;
    list.current?.querySelector(`#${holdRowId(selected)}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected, sections, collapsed]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const visible = visibleHolds(sections, collapsed);
    if (visible.length === 0) return;
    const at = visible.findIndex((h) => h.index === selected);
    const next = at === -1 ? 0 : Math.min(Math.max(at + (e.key === 'ArrowDown' ? 1 : -1), 0), visible.length - 1);
    send({ type: 'hold.select', index: visible[next]!.index });
  };

  if (holds.length === 0) return <div className="placeholder">No holds yet.</div>;
  return (
    <div ref={list} className="navigator" role="listbox" aria-label="Holds" tabIndex={0} onKeyDown={onKey}>
      {sections.map((sec) => (
        <section key={sec.id} className={`nav-section${sec.dark ? ' dark' : ''}`}>
          <SectionHeader section={sec} open={!collapsed.has(sec.id)} />
          {!collapsed.has(sec.id) && sec.holds.map((h) => (
            <HoldRow key={h.index} hold={h} dark={sec.dark} selected={h.index === selected}
              changed={beatChange(h.beat, claude, changed)} />
          ))}
        </section>
      ))}
    </div>
  );
}

function SectionHeader({ section, open }: { section: NavigatorSection; open: boolean }) {
  const toggle = () => send({ type: 'thumbs.setCollapsed', section: section.id, collapsed: open });
  return (
    <button type="button" className="nav-header" aria-expanded={open} onClick={toggle} title={open ? 'Collapse' : 'Expand'}>
      <ChevronIcon open={open} />
      {section.isBackup ? <TrayIcon /> : section.dark ? <span className="moon"><MoonIcon /></span> : null}
      <span className="nav-title">{section.title}</span>
      <span className="nav-count">{section.holds.length}</span>
    </button>
  );
}
