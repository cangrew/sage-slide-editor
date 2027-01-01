// The talk window (TalkWindow.swift): navigator (Beats | Materials) | canvas | inspector or
// Claude, with the error banner over the canvas, the transport and the status line under it.
// Panes and overlays come from their feature folders.
import { useEffect, useRef, useState } from 'react';
import { bootFocusRequest, send, useAppState } from './store.ts';
import { isNewAsk } from './claude/ask-focus.ts';
import { EmptyState } from './shell/EmptyState.tsx';
import { PackageOffer } from './shell/PackageOffer.tsx';
import { SplitPane } from './shell/SplitPane.tsx';
import { Tabs } from './shell/Tabs.tsx';
import { CanvasHost } from './canvas/CanvasHost.tsx';
import { NavigatorPane } from './thumbs/NavigatorPane.tsx';
import { InspectorPane } from './thumbs/InspectorPane.tsx';
import { TransportBar } from './thumbs/TransportBar.tsx';
import { MaterialsPane } from './claude/MaterialsPane.tsx';
import { ClaudePane } from './claude/ClaudePane.tsx';
import { ThumbsOverlays } from './thumbs/Overlays.tsx';
import { ClaudeOverlays } from './claude/Overlays.tsx';
import { ThemesOverlays } from './themes/Overlays.tsx';
import { PublishOverlays } from './publish/Overlays.tsx';
import { PresentOverlays } from './present/Overlays.tsx';

export type NavigatorTab = 'beats' | 'materials';
export type RightTab = 'inspector' | 'claude';

/** Lets a feature switch the right pane (Claude asks for permission: show the Claude tab). */
export const rightTabRequests = new EventTarget();

export function App() {
  const s = useAppState();
  const [left, setLeft] = useState(240);
  const [right, setRight] = useState(320);
  const [nav, setNav] = useState<NavigatorTab>('beats');
  const [pane, setPane] = useState<RightTab>('inspector');
  useRightTabRequests(setPane);
  useShowClaudeOnAsk(s.claude.focusRequest, setPane);
  const overlays = (<><ThumbsOverlays /><ClaudeOverlays /><ThemesOverlays /><PublishOverlays /><PresentOverlays /></>);
  if (!s.document.talk) {
    return (
      <div className="app">
        <EmptyState />
        {s.error && <ErrorBanner text={s.error} />}
        {overlays}
      </div>
    );
  }
  return (
    <div className="app">
      <SplitPane left={left} right={right} onLeft={setLeft} onRight={setRight}
        leftPane={
          <aside className="pane navigator-pane" aria-label="Navigator">
            <Tabs value={nav} onChange={setNav} items={[['beats', 'Beats'], ['materials', 'Materials']]} />
            <div className="pane-body">{nav === 'beats' ? <NavigatorPane /> : <MaterialsPane />}</div>
          </aside>
        }
        rightPane={
          <aside className="pane right-pane" aria-label="Inspector and Claude">
            <Tabs value={pane} onChange={setPane} items={[['inspector', 'Inspector'], ['claude', 'Claude']]} />
            <div className="pane-body">{pane === 'inspector' ? <InspectorPane /> : <ClaudePane />}</div>
          </aside>
        }
      >
        <main className="canvas-column">
          <div className="canvas-area">
            <CanvasHost />
            {s.error && <ErrorBanner text={s.error} />}
          </div>
          <TransportBar />
          {s.document.offerPackage && <PackageOffer />}
          <footer className="status-line" aria-live="polite">{s.status ?? ''}</footer>
        </main>
      </SplitPane>
      {overlays}
    </div>
  );
}

function useRightTabRequests(set: (t: RightTab) => void) {
  useEffect(() => {
    const on = (e: Event) => set((e as CustomEvent<RightTab>).detail);
    rightTabRequests.addEventListener('show', on);
    return () => rightTabRequests.removeEventListener('show', on);
  }, [set]);
}

/** Every Ask Claude (a new focusRequest) shows the Claude tab; the pane then focuses its composer. */
function useShowClaudeOnAsk(focusRequest: number, set: (t: RightTab) => void) {
  const taken = useRef(0);
  useEffect(() => {
    if (!isNewAsk(focusRequest, bootFocusRequest(), taken.current)) return;
    taken.current = focusRequest;
    set('claude');
  }, [focusRequest, set]);
}

function ErrorBanner({ text }: { text: string }) {
  return (
    <div className="error-banner" role="alert">
      <span>{text}</span>
      <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => send({ type: 'status.clearError' })}>×</button>
    </div>
  );
}
