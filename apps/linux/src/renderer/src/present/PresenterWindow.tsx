// The presenter window (PresenterView in Presentation.swift): clocks and the mode badge, the
// current frame mirrored (NOW), the next hold (NEXT), the notes, and the key legend. Its keys are
// read by the main process, which owns the presentation; this only renders the state.
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { WebviewElement } from '../env.d.ts';
import { send, useAppState } from '../store.ts';
import type { PresentState } from '../../../shared/state/present.ts';
import { presenterClocks, wallClock } from './clock.ts';
import './presenter.css';

const TICK_MS = 250;

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function Caption({ text }: { text: string }) {
  return <div className="pv-caption">{text}</div>;
}

function Header({ p }: { p: PresentState }) {
  const now = useNow();
  const c = presenterClocks(p, now);
  const openDisplays = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    send({ type: 'present.displaysMenu', x: Math.round(r.left), y: Math.round(r.bottom) });
  };
  const rehearsing = p.mode === 'rehearse';
  return (
    <header className="pv-header">
      <div className="pv-clock" data-testid="presenter.clock">{wallClock(now)}</div>
      <div className="pv-stat"><Caption text="ELAPSED" /><div className="pv-stat-value">{c.elapsed}</div></div>
      <div className="pv-stat"><Caption text="REMAINING" /><div className={`pv-stat-value pv-tone-${c.tone}`}>{c.remaining}</div></div>
      <div className="pv-spacer" />
      <button type="button" className="pv-displays" title="Choose the displays for the film and these notes, or swap them" onClick={openDisplays}>
        Displays ▾
      </button>
      <div className="pv-mode">
        <div className={`pv-badge ${rehearsing ? 'pv-rehearsing' : 'pv-presenting'}`}>{rehearsing ? 'REHEARSING' : 'PRESENTING'}</div>
        <div className="pv-position">{p.positionLabel + (p.playing ? ' · ▶' : '')}</div>
      </div>
    </header>
  );
}

function Mirror() {
  const ref = useRef<WebviewElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let attached = false;
    const ready = () => {
      if (attached) return;
      attached = true;
      send({ type: 'present.attachMirror', webContentsId: el.getWebContentsId() });
    };
    el.addEventListener('dom-ready', ready);
    return () => el.removeEventListener('dom-ready', ready);
  }, []);
  return <webview ref={ref} className="pv-mirror" src="about:blank" partition="film" data-testid="presenter.mirror" />;
}

function Next({ p }: { p: PresentState }) {
  const n = p.next;
  return (
    <section className="pv-next">
      <Caption text="NEXT" />
      <div className="pv-card">
        {n?.thumbnail ? <img src={n.thumbnail} alt="" draggable={false} />
          : n ? <span className="pv-card-label">{n.title}</span>
          : <span className="pv-card-label">End of talk</span>}
      </div>
      <div className="pv-next-label" data-testid="presenter.next">{p.nextLabel}</div>
    </section>
  );
}

export function PresenterWindow() {
  const p = useAppState().present;
  return (
    <div className="pv-root">
      <Header p={p} />
      <div className="pv-films">
        <section className="pv-now">
          <Caption text="NOW" />
          <div className="pv-frame"><Mirror /></div>
        </section>
        <Next p={p} />
      </div>
      <section className="pv-notes">
        <Caption text="NOTES" />
        <div className="pv-current">{p.currentTitle}</div>
        <div className={`pv-notes-text${p.notes ? '' : ' pv-muted'}`} data-testid="presenter.notes">
          {p.notes || 'No notes for this hold.'}
        </div>
      </section>
      <footer className="pv-legend">Space / → play to next hold · ← back · Enter play through · Esc end</footer>
    </div>
  );
}
