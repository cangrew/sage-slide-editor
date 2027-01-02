// The talk window (TalkWindow.swift): navigator (Beats | Layers | Materials) | canvas | inspector,
// animation or Claude, with the error banner over the canvas, the transport and the status line
// under it.
// Panes and overlays come from their feature folders.
import { useCallback, useEffect, useRef, useState } from 'react';
import { send, useAppState } from './store.ts';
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
import { AnimationPane } from './animations/AnimationPane.tsx';
import type { PaneMode } from './animations/animations-view.ts';
import { LayersPane } from './layout/LayersPane.tsx';
import { ThumbsOverlays } from './thumbs/Overlays.tsx';
import { ClaudeOverlays } from './claude/Overlays.tsx';
import { ThemesOverlays } from './themes/Overlays.tsx';
import { PublishOverlays } from './publish/Overlays.tsx';
import { PresentOverlays } from './present/Overlays.tsx';

export type NavigatorTab = 'beats' | 'layers' | 'materials';
export type RightTab = 'inspector' | 'animation' | 'claude';

const NAV_TABS: [NavigatorTab, string][] = [['beats', 'Beats'], ['layers', 'Layers'], ['materials', 'Materials']];
const RIGHT_TABS: [RightTab, string][] = [['inspector', 'Inspector'], ['animation', 'Animation'], ['claude', 'Claude']];

/** Lets a feature switch the right pane (Claude asks for permission: show the Claude tab). */
export const rightTabRequests = new EventTarget();

export function App() {
  const s = useAppState();
  const [left, setLeft] = useState(240);
  const [right, setRight] = useState(320);
  const [nav, setNav] = useState<NavigatorTab>('beats');
  const [pane, setPane] = useState<RightTab>('inspector');
  // Each opening of the Animation pane mounts it afresh (n), in the mode the opener asks for.
  const [anim, setAnim] = useState<{ n: number; mode: PaneMode }>({ n: 0, mode: 'beat' });
  const openAnimations = useCallback((mode: PaneMode) => {
    setAnim((a) => ({ n: a.n + 1, mode }));
    setPane('animation');
  }, []);
  const elementAnimations = useCallback((id: string) => {
    send({ type: 'layers.select', id });
    openAnimations('element');
  }, [openAnimations]);
  useRightTabRequests(setPane);
  useAnimationTabRequests(s.animations.shown, openAnimations);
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
            <Tabs value={nav} onChange={setNav} items={NAV_TABS} />
            <div className="pane-body">{navigator(nav, elementAnimations)}</div>
          </aside>
        }
        rightPane={
          <aside className="pane right-pane" aria-label="Inspector, Animation and Claude">
            <Tabs value={pane} onChange={setPane} items={RIGHT_TABS} />
            <div className="pane-body"><RightPane tab={pane} anim={anim} /></div>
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
          <footer className="status-line" aria-live="polite">
            {s.status ?? ''}
            {s.statusAsk && s.statusAsk.status === s.status && <button type="button" onClick={() => send({ type: 'claude.askAbout', ...s.statusAsk!.ask })}>Ask Claude</button>}
          </footer>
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

function navigator(tab: NavigatorTab, onAnimations: (id: string) => void) {
  if (tab === 'layers') return <LayersPane onAnimations={onAnimations} />;
  return tab === 'beats' ? <NavigatorPane /> : <MaterialsPane />;
}

function RightPane({ tab, anim }: { tab: RightTab; anim: { n: number; mode: PaneMode } }) {
  if (tab === 'inspector') return <InspectorPane />;
  return tab === 'animation' ? <AnimationPane key={anim.n} initialMode={anim.mode} /> : <ClaudePane />;
}

/** Show Animations (the menu or the inspector's link bumps the counter) opens the pane afresh, in Beat mode. */
function useAnimationTabRequests(shown: number, open: (mode: PaneMode) => void) {
  const seen = useRef(shown);
  useEffect(() => {
    if (shown === seen.current) return;
    seen.current = shown;
    open('beat');
  }, [shown, open]);
}

function ErrorBanner({ text }: { text: string }) {
  return (
    <div className="error-banner" role="alert">
      <span>{text}</span>
      <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => send({ type: 'status.clearError' })}>×</button>
    </div>
  );
}
