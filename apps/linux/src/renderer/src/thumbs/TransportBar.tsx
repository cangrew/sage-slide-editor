// The transport bar under the canvas (TransportBar.swift): previous, play to the next hold (skip
// to it while playing), play through (pause while playing), the scrubber, the hold and time labels.
import { useMemo } from 'react';
import { TransportModel } from '@sage/app-core/transport';
import { send, useAppState } from '../store.ts';
import { ForwardIcon, PauseIcon, PlayIcon, PrevIcon, SkipIcon } from './icons.tsx';
import { Scrubber } from './Scrubber.tsx';
import './thumbs.css';

export function TransportBar() {
  const s = useAppState();
  const { holds, chapters, duration } = s.document;
  const { t, playing } = s.playback;
  const m = useMemo(() => new TransportModel(holds, chapters, duration), [holds, chapters, duration]);
  const off = holds.length === 0;
  return (
    <div className="transport" aria-label="Transport">
      <button type="button" className="tbtn" disabled={off} title="Previous hold (←)" aria-label="Previous hold"
        onClick={() => send({ type: 'film.prev' })}><PrevIcon /></button>
      <button type="button" className="tbtn" disabled={off} title={playing ? 'Skip to the hold (→)' : 'Play to the next hold (Space, →)'}
        aria-label={playing ? 'Skip to the hold' : 'Play to the next hold'} onClick={() => send({ type: 'film.next' })}>
        {playing ? <SkipIcon /> : <PlayIcon />}
      </button>
      <button type="button" className="tbtn" disabled={off} title={playing ? 'Pause (Return)' : 'Play through (Return)'}
        aria-label={playing ? 'Pause' : 'Play through'} onClick={() => send({ type: 'film.through' })}>
        {playing ? <PauseIcon /> : <ForwardIcon />}
      </button>
      <Scrubber model={m} t={t} disabled={off} />
      <span className="transport-hold">{m.holdLabel(t)}</span>
      <span className="transport-time">{m.timeLabel(t)}</span>
    </div>
  );
}
