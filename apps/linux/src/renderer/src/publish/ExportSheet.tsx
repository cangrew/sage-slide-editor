// File > Export > PNGs / PDF (ExportSheet in PublishSheet.swift): progress while the sidecar
// renders, then where the files went.
import type { ExportView } from '../../../shared/state/publish.ts';
import { send } from '../store.ts';
import { plural } from './diff-lines.ts';
import { Note, Sheet } from './Sheet.tsx';

export function ExportSheet({ exp, exporting }: { exp: ExportView | null; exporting: boolean }) {
  const hide = () => send({ type: 'export.hide' });
  const r = exp?.result ?? null;
  return (
    <Sheet label="Export" width={460} onCancel={hide} id="export">
      <div className="sheet-body compact">
        <h3 className="sheet-title">{exp?.kind === 'pdf' ? 'Export PDF of Holds' : 'Export PNGs of Holds'}</h3>
        {exp && (exp.phase.kind === 'running' || exp.phase.kind === 'idle') && (
          <>
            <progress className="bar" max={1} value={exp.fraction} data-id="export.progress" />
            <div className="muted">{exp.label}</div>
          </>
        )}
        {exp?.phase.kind === 'done' && (
          <>
            <Note tone="ok" icon="✓">{exp.label}</Note>
            {r && <div className="mono caption path" title={exp.shown ?? ''}>{exp.saved ?? (r.kind === 'pdf' ? (r.files[0] ?? r.dir) : r.dir)}</div>}
            {r && r.errors.length > 0 && (
              <Note tone="warn" icon="⚠">{plural(r.errors.length, 'page error')} while rendering: {r.errors[0]}</Note>
            )}
          </>
        )}
        {exp?.phase.kind === 'failed' && <Note tone="error" icon="✕">{exp.phase.message}</Note>}
      </div>
      <footer className="sheet-footer">
        <span className="spacer" />
        {r && <button type="button" onClick={() => send({ type: 'export.reveal' })}>Show in File Manager</button>}
        {r?.kind === 'pdf' && <button type="button" onClick={() => send({ type: 'export.open' })}>Open</button>}
        <button type="button" className="primary" onClick={hide}>{exporting ? 'Hide' : 'Done'}</button>
      </footer>
    </Sheet>
  );
}
