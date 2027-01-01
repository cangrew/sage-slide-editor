// The Claude tab of the right-hand column (ClaudePane.swift): the streamed transcript with
// compact tool rows, an inline permission card, a cost and context footer, and the prompt.
// Files dropped from the Materials tab or the file manager are attached to the next message.
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { bootFocusRequest, send, useAppState } from '../store.ts';
import type { ClaudeState } from '../../../shared/state/claude.ts';
import { entryKey, MATERIAL_MIME } from './drag.ts';
import { isNewAsk } from './ask-focus.ts';
import { Icon } from './Icon.tsx';
import { ClaudeFooter } from './ClaudeFooter.tsx';
import { EntryView, PermissionCard } from './Transcript.tsx';
import { followHelp, lastComponent, stateText, stateTone } from './pane-text.ts';
import './claude.css';

export function ClaudePane() {
  const c = useAppState().claude;
  const [targeted, setTargeted] = useState(false);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setTargeted(false);
    const paths = droppedPaths(e);
    if (paths.length > 0) send({ type: 'claude.attach', paths });
  };
  const accepts = (e: DragEvent) => e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes(MATERIAL_MIME);
  return (
    <div className={`claude-pane${targeted ? ' drop-target' : ''}`} data-testid="claude.pane"
      onDragOver={(e) => { if (accepts(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setTargeted(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setTargeted(false); }}
      onDrop={onDrop}>
      <Header c={c} />
      <TranscriptView c={c} />
      <ClaudeFooter c={c} />
      {c.attachments.length > 0 && <Chips attachments={c.attachments} />}
      {/* An ask re-seeds the composer with its draft, even while the pane is showing. */}
      <Prompt key={c.focusRequest} c={c} />
    </div>
  );
}

/** Material rows carry their path; files from the file manager are resolved by the preload. */
function droppedPaths(e: DragEvent): string[] {
  const material = e.dataTransfer.getData(MATERIAL_MIME);
  if (material) return material.split('\n').filter(Boolean);
  return [...e.dataTransfer.files].map((f) => window.sage.pathForFile(f)).filter((p) => p !== '');
}

function Header({ c }: { c: ClaudeState }) {
  const [menu, setMenu] = useState(false);
  return (
    <div className="claude-header">
      <span className={`state-dot ${stateTone(c.phase)}`} />
      <span className="state-text">{stateText(c.phase, c.statusMessage, c.sessionId)}</span>
      <span className="spacer" />
      <button type="button" className={`follow${c.followsClaude ? ' on' : ''}`} aria-pressed={c.followsClaude}
        title={followHelp(c.followsClaude)} data-testid="claude.follow"
        onClick={() => send({ type: 'claude.follow', on: !c.followsClaude })}>
        <Icon name={c.followsClaude ? 'scope' : 'pin'} size={12} />Follow
      </button>
      <div className="menu-anchor">
        <button type="button" className="icon-button" aria-label="More" aria-haspopup="menu" aria-expanded={menu}
          onClick={() => setMenu(!menu)} onBlur={() => setTimeout(() => setMenu(false), 150)}>
          <Icon name="more" size={15} />
        </button>
        {menu && (
          <div className="popup-menu" role="menu">
            <button type="button" role="menuitem" onClick={() => { setMenu(false); send({ type: 'claude.reset' }); }}>New Conversation</button>
          </div>
        )}
      </div>
    </div>
  );
}

function TranscriptView({ c }: { c: ClaudeState }) {
  const scroller = useRef<HTMLDivElement>(null);
  const pending = c.permissions[0];
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [c.entries, pending?.id]);
  return (
    <div className="claude-transcript" ref={scroller}>
      {c.entries.length === 0 && (
        <div className="claude-empty">
          <div>Ask Claude to build or revise the talk.</div>
          <div className="muted">It edits the talk files, the canvas follows its changes, and it checks frames with the app.</div>
        </div>
      )}
      {c.entries.map((e) => {
        const key = entryKey(e);
        return <EntryView key={key} entry={e} expanded={e.kind === 'tool' && c.expanded.includes(e.row.id)} />;
      })}
      {pending && <PermissionCard request={pending} />}
    </div>
  );
}

function Chips({ attachments }: { attachments: readonly string[] }) {
  return (
    <div className="claude-chips" data-testid="claude.attachments">
      {attachments.map((p) => (
        <span key={p} className="chip" title={p}>
          <Icon name="paperclip" size={11} /><span className="chip-name">{lastComponent(p)}</span>
          <button type="button" className="icon-button" aria-label={`Remove ${p}`} title={`Remove ${p}`}
            onClick={() => send({ type: 'claude.detach', path: p })}><Icon name="cross" size={10} /></button>
        </span>
      ))}
    </div>
  );
}

/** The last ask the composer took the focus for (showing the tab again later does not refocus). */
let focusedRequest = 0;

function Prompt({ c }: { c: ClaudeState }) {
  const [draft, setDraft] = useState(c.draft);
  const field = useRef<HTMLTextAreaElement>(null);
  // Remounted by every ask (key={focusRequest}): take the focus once, caret after the prefilled draft.
  useEffect(() => {
    const el = field.current;
    if (!el || !isNewAsk(c.focusRequest, bootFocusRequest(), focusedRequest)) return;
    focusedRequest = c.focusRequest;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [c.focusRequest]);
  const busy = c.phase === 'running' || c.phase === 'starting';
  const change = (text: string) => { setDraft(text); send({ type: 'claude.draft', text }); };
  const submit = () => {
    if (draft.trim() === '') return;
    send({ type: 'claude.send', text: draft });
    setDraft('');
  };
  return (
    <div className="claude-prompt">
      <textarea ref={field} value={draft} placeholder="Message Claude" aria-label="Message Claude" rows={1} data-testid="claude.prompt"
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          submit();
        }} />
      {busy
        ? <button type="button" className="icon-button send" title="Stop" aria-label="Stop" data-testid="claude.stop"
            onClick={() => send({ type: 'claude.interrupt' })}><Icon name="stop" size={20} /></button>
        : <button type="button" className="icon-button send" title="Send (Ctrl+Enter)" aria-label="Send" data-testid="claude.send"
            disabled={draft.trim() === ''} onClick={submit}><Icon name="send" size={20} /></button>}
    </div>
  );
}
