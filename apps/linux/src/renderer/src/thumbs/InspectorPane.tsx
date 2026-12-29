// The inspector (InspectorView.swift): Object, Beat and Chapter tabs. Every change is one
// talk.edit, written at once. Selecting an object on the canvas shows the Object tab; the last
// edit's error shows under the tabs.
import { useEffect, useState } from 'react';
import { Tabs } from '../shell/Tabs.tsx';
import { useAppState } from '../store.ts';
import { BeatInspector, ChapterInspector } from './BeatInspector.tsx';
import { WarnIcon } from './icons.tsx';
import { ObjectInspector } from './ObjectInspector.tsx';
import './thumbs.css';

type InspectorTab = 'object' | 'beat' | 'chapter';

export function InspectorPane() {
  const s = useAppState();
  const [tab, setTab] = useState<InspectorTab>('object');
  const selected = s.editing.selection?.id ?? null;
  useEffect(() => { if (selected !== null) setTab('object'); }, [selected]);
  const error = s.thumbs.editError;
  return (
    <div className="inspector">
      <Tabs value={tab} onChange={setTab} items={[['object', 'Object'], ['beat', 'Beat'], ['chapter', 'Chapter']]} />
      <div className="inspector-body">
        {tab === 'object' ? <ObjectInspector /> : tab === 'beat' ? <BeatInspector /> : <ChapterInspector />}
      </div>
      {error && (
        <div className="inspector-error" role="alert" data-id="inspector.error"><WarnIcon /><span>{error}</span></div>
      )}
    </div>
  );
}
