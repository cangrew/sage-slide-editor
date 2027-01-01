// The Claude pane's transcript rows (ClaudePane.swift ChatEntryView, ToolRowView, PermissionCard).
import { useEffect } from 'react';
import { send } from '../store.ts';
import type { ChatEntryView, ContextView, PermissionView, ToolRowView } from '../../../shared/state/claude.ts';
import { Icon } from './Icon.tsx';
import { Markdown } from './Markdown.tsx';
import { TOOL_STATUS_LABEL, contextChipLabel, contextChipTestId, toolIcon, toolTitle } from './pane-text.ts';

export function EntryView({ entry, expanded }: { entry: ChatEntryView; expanded: boolean }) {
  switch (entry.kind) {
    case 'user':
      return (
        <div className="chat-user">
          <div className="bubble">{entry.text}</div>
          <ContextChip context={entry.context} />
        </div>
      );
    case 'assistant': return <Markdown text={entry.text} />;
    case 'tool': return <ToolRow row={entry.row} expanded={expanded} />;
    case 'notice':
      return (
        <div className={`chat-notice${entry.isError ? ' error' : ''}`}>
          <Icon name={entry.isError ? 'warning' : 'stop'} size={12} /><span>{entry.text}</span>
        </div>
      );
  }
}

/** The context a message carried or the next one carries; nothing without a context. */
export function ContextChip({ context, title, onRemove }: { context: ContextView | undefined; title?: string; onRemove?: () => void }) {
  const label = contextChipLabel(context);
  if (label === undefined) return null;
  return (
    <span className="chip context-chip" title={title ?? label} data-testid={contextChipTestId(onRemove !== undefined)}>
      <Icon name="scope" size={11} /><span className="chip-name">{label}</span>
      {onRemove && (
        <button type="button" className="icon-button" aria-label="Remove context" title="Remove context"
          onClick={onRemove}><Icon name="cross" size={10} /></button>
      )}
    </span>
  );
}

function ToolStatusIcon({ status }: { status: ToolRowView['status'] }) {
  const label = TOOL_STATUS_LABEL[status];
  if (status === 'running') return <span className="spinner" role="img" aria-label={label} />;
  const name = status === 'done' ? 'check' : status === 'error' ? 'cross' : 'hand';
  return <span className={`tool-status ${status}`} role="img" aria-label={label} title={label}><Icon name={name} size={12} /></span>;
}

/** One tool call: icon, name, summary, status; click to expand its result. */
function ToolRow({ row, expanded }: { row: ToolRowView; expanded: boolean }) {
  const toggle = () => send({ type: 'claude.toggleTool', id: row.id });
  return (
    <div className="tool-row" data-tool={row.name}>
      <button type="button" className="tool-head" onClick={toggle} aria-expanded={row.detail !== undefined ? expanded : undefined}>
        <Icon name={toolIcon(row.name)} size={13} className="muted" />
        <span className="tool-title">{toolTitle(row.name)}</span>
        <span className="tool-summary" title={row.summary}>{row.summary}</span>
        <ToolStatusIcon status={row.status} />
        {row.detail !== undefined && <Icon name="chevron" size={10} className={`chev${expanded ? ' open' : ''}`} />}
      </button>
      {expanded && row.detail !== undefined && <pre className="tool-detail">{row.detail}</pre>}
    </div>
  );
}

/** The approval card behind app.ask: Allow once, Allow for this talk, Deny (Esc). */
export function PermissionCard({ request }: { request: PermissionView }) {
  const answer = (decision: 'allow' | 'allowTalk' | 'deny') => send({ type: 'claude.answer', id: request.id, decision });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      send({ type: 'claude.answer', id: request.id, decision: 'deny' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request.id]);
  const { ask } = request;
  return (
    <div className="permission-card" role="alertdialog" aria-label={ask.title}>
      <div className="perm-title"><Icon name="hand" size={14} /><span>{ask.title}</span></div>
      <div className="perm-reason">{ask.reason}</div>
      {ask.summary !== '' && <pre className="perm-summary">{ask.summary}</pre>}
      <div className="perm-buttons">
        <button type="button" onClick={() => answer('deny')} title="Deny (Esc)">Deny</button>
        <span className="spacer" />
        <button type="button" onClick={() => answer('allowTalk')} title={`Saves: ${ask.scope}`}>Allow for this talk</button>
        <button type="button" className="primary" onClick={() => answer('allow')}>Allow once</button>
      </div>
      <div className="perm-scope">{`“Allow for this talk” saves: ${ask.scope}`}</div>
    </div>
  );
}
