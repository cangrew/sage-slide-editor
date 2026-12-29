// Speaker notes (NotesEditor in InspectorView.swift): saved a second after typing stops, or when
// the beat changes (and, on Linux, when the tab closes with unsaved typing).
import { useEffect, useRef, useState } from 'react';
import { InspectorFormat } from '@sage/app-core/inspector';
import { useAppState } from '../store.ts';
import { applyEdit } from './inspector-controls.tsx';
import { locateBeat } from './inspector-model.ts';

const SAVE_DELAY_MS = 1000;

export function NotesEditor({ refId, notes }: { refId: string; notes: string }) {
  const spine = useAppState().thumbs.spine;
  const [draft, setDraft] = useState(notes);
  const [focused, setFocused] = useState(false);
  const draftRef = useRef(refId);
  const draftText = useRef(notes);
  const spineNow = useRef(spine);
  spineNow.current = spine;

  const save = (forRef: string) => {
    const cur = locateBeat(spineNow.current, forRef);
    const text = draftText.current;
    if (forRef !== draftRef.current || !cur || text === (cur.beat.notes ?? '')) return;
    applyEdit({ op: 'setNotes', args: { ref: forRef, notes: text === '' ? null : text } });
  };
  const update = (text: string) => { draftText.current = text; setDraft(text); };

  useEffect(() => {
    if (draftRef.current === refId) return;
    save(draftRef.current);
    draftRef.current = refId;
    update(notes);
  }, [refId]);
  useEffect(() => { if (!focused) update(notes); }, [notes]);
  useEffect(() => {
    const t = setTimeout(() => save(draftRef.current), SAVE_DELAY_MS);
    return () => clearTimeout(t);
  }, [draft]);
  useEffect(() => () => save(draftRef.current), []);

  return (
    <div className="insp-notes">
      <textarea value={draft} aria-label="Speaker notes" data-id="inspector.notes" rows={7}
        onChange={(e) => update(e.target.value)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
      <span className="insp-notes-summary">{InspectorFormat.notesSummary(draft)}</span>
    </div>
  );
}
