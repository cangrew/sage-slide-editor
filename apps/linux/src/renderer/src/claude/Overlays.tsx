// The Claude pane and the Materials tab (Phase 6): what this feature shows over the talk window.
// The material preview (the Mac's Quick Look), and the switch to the Claude tab when a
// permission card appears.
import { useEffect } from 'react';
import { send, useAppState } from '../store.ts';
import { rightTabRequests } from '../App.tsx';
import type { MaterialPreview } from '../../../shared/state/claude.ts';
import { allFiles } from './material-tree.ts';
import './claude.css';

export function ClaudeOverlays() {
  const s = useAppState();
  const cardId = s.claude.permissions[0]?.id;
  useEffect(() => {
    if (cardId !== undefined) rightTabRequests.dispatchEvent(new CustomEvent('show', { detail: 'claude' }));
  }, [cardId]);
  const preview = s.claude.preview;
  return preview && s.document.talk ? <PreviewOverlay preview={preview} files={allFiles(s.claude.materials)} /> : null;
}

function PreviewOverlay({ preview, files }: { preview: MaterialPreview; files: readonly string[] }) {
  const close = () => send({ type: 'materials.closePreview' });
  useEffect(() => {
    const step = (by: number) => {
      const at = files.indexOf(preview.path);
      const next = at < 0 ? undefined : files[at + by];
      if (next) send({ type: 'materials.preview', path: next });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || (e.key === ' ' && !(e.target instanceof HTMLButtonElement))) send({ type: 'materials.closePreview' });
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') step(1);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') step(-1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [preview.path, files]);
  return (
    <div className="preview-backdrop" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="preview-panel" role="dialog" aria-label={`Preview of ${preview.name}`} data-testid="materials.preview">
        <div className="preview-bar">
          <span className="preview-name" title={preview.path}>{preview.name}</span>
          <button type="button" onClick={() => send({ type: 'claude.attach', paths: [preview.path] })}>Attach to Message</button>
          <button type="button" onClick={() => send({ type: 'materials.reveal', path: preview.path })}>Show in File Manager</button>
          <button type="button" onClick={() => send({ type: 'materials.open', path: preview.path })}>Open</button>
          <button type="button" className="icon-button" aria-label="Close" title="Close (Esc)" onClick={close}>×</button>
        </div>
        <div className="preview-body"><PreviewBody preview={preview} /></div>
      </div>
    </div>
  );
}

function PreviewBody({ preview }: { preview: MaterialPreview }) {
  switch (preview.kind) {
    case 'image': return <img className="preview-image" src={preview.url} alt={preview.name} />;
    case 'pdf': return <iframe className="preview-pdf" src={preview.url} title={preview.name} />;
    case 'text':
      return (
        <pre className="preview-text">{preview.text}{preview.truncated ? '\n\n(The file is longer: only its beginning is shown.)' : ''}</pre>
      );
    case 'none': return <div className="preview-none">{preview.message}</div>;
  }
}
