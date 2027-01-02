// The preset editor sheet (Direct Building B8.3): a Duplicate & Edit draft's metadata, params and
// call list, the problems presets.expand reports, and the two saves. The draft lives in the main
// process (editor-controller.ts); the sheet keeps a local copy so typing never waits on a round trip.
import { useEffect, useState } from 'react';
import {
  addCall, moveCall, removeCall, removeParam, setMeta, setParam, updateCall, type PresetDraft,
} from '@sage/app-core/preset-editor';
import type { Preset } from '@sage/app-core/preset-protocol';
import type { PresetEditorView } from '../../../shared/state/animations.ts';
import { Note, Sheet } from '../publish/Sheet.tsx';
import { send } from '../store.ts';
import './animations.css';

type Param = Preset['params'][string];
type Call = Preset['calls'][number];
type Edit = (d: PresetDraft) => PresetDraft;
const CATEGORIES = ['entrance', 'emphasis', 'exit', 'path'] as const;
const FNS = ['anim', 'draw', 'type'] as const;
const NEW_PARAM: Param = { type: 'number', default: 0 };

/** A time field holds seconds or an expression such as "dur". Text becomes a number only when it
 *  round-trips exactly, so a half-typed "1." or "1.50" keeps its dot and zeros while typing. */
const numOrText = (s: string): number | string => {
  const t = s.trim();
  return t !== '' && String(Number(t)) === t ? Number(t) : s;
};
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const freshName = (params: Preset['params']): string => {
  let n = 1;
  while (Object.hasOwn(params, `param${n}`)) n += 1;
  return `param${n}`;
};

export function PresetEditor({ view, target, canEdit }: { view: PresetEditorView; target: string | null; canEdit: boolean }) {
  const [draft, setDraft] = useState<PresetDraft>({ key: view.key, doc: view.doc });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setDraft({ key: view.key, doc: view.doc }); setError(null); }, [view.key]);
  const preview = () => { if (target) send({ type: 'preset.editor.preview', target, loop: true }); };
  useEffect(() => () => send({ type: 'anim.previewStop' }), []);
  const edit = (change: Edit) => {
    try {
      const next = change(draft);
      setDraft(next);
      setError(null);
      send({ type: 'preset.editor.update', key: next.key, doc: next.doc });
      preview(); // the update lands first, so the preview plays the edited draft
    } catch (e) { setError(message(e)); }
  };
  const close = () => send({ type: 'preset.editor.close' });
  const problems = view.problems;
  return (
    <Sheet label={`Edit ${draft.doc.name}`} width={620} onCancel={close} id="animations.editor">
      <div className="sheet-body compact preset-editor">
        <h2 className="sheet-title">Edit Preset</h2>
        <Metadata doc={draft.doc} edit={edit} />
        <Params params={draft.doc.params} edit={edit} />
        <Calls calls={draft.doc.calls} edit={edit} />
        {error && <Note tone="error" icon="!">{error}</Note>}
        {problems.length > 0 && (
          <ul className="preset-problems" role="alert">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        )}
        {view.status && <p className="anim-status" role="status">{view.status}</p>}
      </div>
      <div className="sheet-footer">
        <button type="button" disabled={!target} title={target ? `Preview on #${target}` : 'Select an element to preview'}
          onClick={preview}>Preview</button>
        <span className="spacer" />
        <button type="button" onClick={close}>Close</button>
        <button type="button" disabled={problems.length > 0} data-id="animations.editor.saveToLibrary"
          onClick={() => send({ type: 'preset.editor.saveToLibrary', key: draft.key })}>Save to My library</button>
        <button type="button" className="primary" disabled={problems.length > 0 || !canEdit} data-id="animations.editor.saveToTalk"
          onClick={() => send({ type: 'preset.editor.saveToTalk', key: draft.key })}>Save to This talk</button>
      </div>
    </Sheet>
  );
}

function Metadata({ doc, edit }: { doc: Preset; edit: (e: Edit) => void }) {
  return (
    <section className="sheet-section">
      <label className="field-row"><span className="field-label">Name</span>
        <input value={doc.name} onChange={(e) => edit((d) => setMeta(d, { name: e.target.value }))} /></label>
      <label className="field-row"><span className="field-label">Category</span>
        <select value={doc.category} onChange={(e) => edit((d) => setMeta(d, { category: e.target.value as Preset['category'] }))}>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select></label>
      <label className="field-row"><span className="field-label">Duration (s)</span>
        <input type="number" min={0} step={0.1} value={doc.dur}
          onChange={(e) => { const dur = e.target.valueAsNumber; if (Number.isFinite(dur)) edit((d) => setMeta(d, { dur })); }} /></label>
      <label className="field-row"><span className="field-label">Description</span>
        <input value={doc.description ?? ''}
          onChange={(e) => edit((d) => setMeta(d, { description: e.target.value || undefined }))} /></label>
    </section>
  );
}

function Params({ params, edit }: { params: Preset['params']; edit: (e: Edit) => void }) {
  return (
    <section className="sheet-section">
      <h3>Params</h3>
      {Object.entries(params).map(([name, p]) => (
        <div key={name} className="field-row preset-param">
          <code className="field-label">{name}</code>
          <input placeholder="Label" value={p.label ?? ''}
            onChange={(e) => edit((d) => setParam(d, name, { ...p, label: e.target.value || undefined }))} />
          <ParamDefault param={p} onChange={(next) => edit((d) => setParam(d, name, next))} />
          <button type="button" aria-label={`Remove ${name}`} onClick={() => edit((d) => removeParam(d, name))}>Remove</button>
        </div>
      ))}
      <button type="button" className="preset-add" onClick={() => edit((d) => setParam(d, freshName(d.doc.params), NEW_PARAM))}>Add Param</button>
    </section>
  );
}

function ParamDefault({ param, onChange }: { param: Param; onChange: (p: Param) => void }) {
  if (param.type === 'number') {
    return (
      <input type="number" aria-label="Default" value={param.default} min={param.min} max={param.max} step={param.step}
        onChange={(e) => { const v = e.target.valueAsNumber; if (Number.isFinite(v)) onChange({ ...param, default: v }); }} />
    );
  }
  if (param.type === 'enum') {
    return (
      <select aria-label="Default" value={param.default} onChange={(e) => onChange({ ...param, default: e.target.value })}>
        {Object.keys(param.values).map((v) => <option key={v} value={v}>{v}</option>)}
      </select>
    );
  }
  return <input aria-label="Default" value={param.default} onChange={(e) => onChange({ ...param, default: e.target.value })} />;
}

function Calls({ calls, edit }: { calls: readonly Call[]; edit: (e: Edit) => void }) {
  return (
    <section className="sheet-section">
      <h3>Calls</h3>
      <ol className="preset-calls">
        {calls.map((c, i) => (
          <li key={i} className="field-row">
            <select aria-label="Function" value={c.fn} onChange={(e) => edit((d) => updateCall(d, i, { fn: e.target.value as Call['fn'] }))}>
              {FNS.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
            <input aria-label="At" title="Start (s or expression)" value={String(c.at)}
              onChange={(e) => edit((d) => updateCall(d, i, { at: numOrText(e.target.value) }))} />
            <input aria-label="Duration" title="Duration (s or expression)" value={String(c.dur)}
              onChange={(e) => edit((d) => updateCall(d, i, { dur: numOrText(e.target.value) }))} />
            <input aria-label="Ease" placeholder="ease" value={c.ease ?? ''}
              onChange={(e) => edit((d) => updateCall(d, i, { ease: e.target.value || undefined }))} />
            <span className="muted">{c.kf.length} keyframes</span>
            <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => edit((d) => moveCall(d, i, i - 1))}>↑</button>
            <button type="button" aria-label="Move down" disabled={i === calls.length - 1} onClick={() => edit((d) => moveCall(d, i, i + 1))}>↓</button>
            <button type="button" aria-label="Remove call" disabled={calls.length === 1} onClick={() => edit((d) => removeCall(d, i))}>Remove</button>
          </li>
        ))}
      </ol>
      <button type="button" className="preset-add" onClick={() => edit((d) => addCall(d))}>Add Call</button>
    </section>
  );
}
