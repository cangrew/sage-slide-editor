// The talk window (TalkWindow.swift): navigator | canvas | inspector or Claude, with the error
// banner over the canvas and the status line under it. Panes come from their feature folders.
import { useState } from 'react';
import { send, useAppState } from './store.ts';
import { EmptyState } from './shell/EmptyState.tsx';
import { PackageOffer } from './shell/PackageOffer.tsx';
import { SplitPane } from './shell/SplitPane.tsx';
import { CanvasHost } from './canvas/CanvasHost.tsx';

export function App() {
  const s = useAppState();
  const [left, setLeft] = useState(240);
  const [right, setRight] = useState(320);
  if (!s.document.talk) {
    return (
      <div className="app">
        <EmptyState />
        {s.error && <ErrorBanner text={s.error} />}
      </div>
    );
  }
  return (
    <div className="app">
      <SplitPane left={left} right={right} onLeft={setLeft} onRight={setRight}
        leftPane={<aside className="pane navigator-pane" aria-label="Navigator" />}
        rightPane={<aside className="pane right-pane" aria-label="Inspector" />}
      >
        <main className="canvas-column">
          <div className="canvas-area">
            <CanvasHost />
            {s.error && <ErrorBanner text={s.error} />}
          </div>
          {s.document.offerPackage && <PackageOffer />}
          <footer className="status-line" aria-live="polite">{s.status ?? ''}</footer>
        </main>
      </SplitPane>
    </div>
  );
}

function ErrorBanner({ text }: { text: string }) {
  return (
    <div className="error-banner" role="alert">
      <span>{text}</span>
      <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => send({ type: 'status.clearError' })}>×</button>
    </div>
  );
}
