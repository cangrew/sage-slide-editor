// The canvas (CanvasHost.swift): the film's <webview>, which the main process loads and drives,
// with the build toolbar over its corner and the format bar floating over the selected object.
import { useEffect, useRef } from 'react';
import type { WebviewElement } from '../env.d.ts';
import { send, useAppState } from '../store.ts';
import { BuildToolbar } from './BuildToolbar.tsx';
import { FormatBar } from './FormatBar.tsx';

export function CanvasHost() {
  const ref = useRef<WebviewElement>(null);
  const s = useAppState();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let attached = false;
    const ready = () => {
      if (attached) return;
      attached = true;
      send({ type: 'canvas.attach', webContentsId: el.getWebContentsId() });
    };
    el.addEventListener('dom-ready', ready);
    return () => el.removeEventListener('dom-ready', ready);
  }, []);
  const sel = s.editing.selection;
  const showBar = !!sel?.rect && sel.editable && s.editing.canEdit && !s.playback.playing;
  return (
    <div className="canvas-host">
      <webview ref={ref} className="canvas-film" src="about:blank" partition="film" />
      {s.editing.canEdit && <BuildToolbar />}
      {showBar && sel?.rect && <FormatBar rect={sel.rect} host={ref} />}
    </div>
  );
}
