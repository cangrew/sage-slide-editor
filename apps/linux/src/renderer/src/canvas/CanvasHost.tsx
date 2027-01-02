// The canvas (CanvasHost.swift): the film's <webview>, which the main process loads and drives,
// with the build toolbar over its corner, the format bar floating over the selected object and,
// inside a drawing, a pill naming it.
import { useEffect, useRef } from 'react';
import { describeCanvasObject } from '@sage/app-core/inspector-canvas';
import type { WebviewElement } from '../env.d.ts';
import { send, useAppState } from '../store.ts';
import { BuildToolbar, ConnectorTool } from './BuildToolbar.tsx';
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
  const scope = s.editing.canEdit && !s.playback.playing ? s.editing.scope : null;
  return (
    <div className="canvas-host">
      <webview ref={ref} className="canvas-film" src="about:blank" partition="film" />
      {s.editing.canEdit && <BuildToolbar extraTools={<ConnectorTool />} />}
      {showBar && sel?.rect && <FormatBar rect={sel.rect} host={ref} />}
      {scope !== null && (
        <div className="scope-pill" role="status">
          <span>Drawing: {describeCanvasObject(scope)}</span>
          <button type="button" title="Leave Drawing" onClick={() => send({ type: 'diagram.leaveDrawing' })}>Leave</button>
        </div>
      )}
    </div>
  );
}
