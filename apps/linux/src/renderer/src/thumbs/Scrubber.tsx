// The scrubber (TransportBar.swift's Scrubber): a capsule per chapter (dark chapters purple)
// filled up to t, a tick per hold (backups orange), and a knob that grows on hover or drag.
// Dragging sends film.scrub at most once a frame; the main process keeps one seek in flight.
import { useRef, useState, type PointerEvent } from 'react';
import type { TransportModel } from '@sage/app-core/transport';
import { send } from '../store.ts';

interface Props { model: TransportModel; t: number; disabled: boolean }

export function Scrubber({ model, t, disabled }: Props) {
  const [hovering, setHovering] = useState(false);
  const [dragging, setDragging] = useState(false);
  const pending = useRef<number | null>(null);
  const frame = useRef<number | null>(null);
  const big = hovering || dragging;
  const f = model.fraction(t);
  const tip = model.segments.find((s) => f >= s.x && f <= s.x + s.width)?.label ?? '';

  const seekTo = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    pending.current = model.time(Math.min(Math.max((e.clientX - r.left) / Math.max(r.width, 1), 0), 1));
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      if (pending.current !== null) send({ type: 'film.scrub', t: pending.current });
      pending.current = null;
    });
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    seekTo(e);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => { if (dragging) seekTo(e); };
  const up = () => setDragging(false);

  return (
    <div className={`scrubber${big ? ' big' : ''}`} title={tip} role="slider" aria-label="Scrubber" aria-disabled={disabled}
      aria-valuemin={0} aria-valuemax={Math.round(model.duration)} aria-valuenow={Math.round(t)} aria-valuetext={model.timeLabel(t)}
      onPointerEnter={() => setHovering(true)} onPointerLeave={() => setHovering(false)}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {model.segments.map((s) => (
        <div key={s.id} className={`segment${s.dark ? ' dark' : ''}`}
          style={{ left: `${s.x * 100}%`, width: `calc(${s.width * 100}% - 2px)` }}>
          <div className="segment-fill" style={{ width: `${model.fill(s, t) * 100}%` }} />
        </div>
      ))}
      {model.ticks.map((k) => (
        <div key={k.hold} className={`tick${k.backup ? ' backup' : ''}`} style={{ left: `${k.x * 100}%` }} />
      ))}
      <div className="knob" style={{ left: `${f * 100}%` }} />
    </div>
  );
}
