// The first-run sheet (OnboardingSheet.swift): runtime, sidecar, Claude sign-in and render
// browser checks, the browser download with progress, and the third-party login caveat. Shown
// once per computer, and again from Help > Setup Assistant…
import type { OnboardingStatus, OnboardingStepView, OnboardingView } from '../../../shared/state/publish.ts';
import { send } from '../store.ts';
import { Sheet } from './Sheet.tsx';

const ICONS: Record<OnboardingStatus, string> = { pending: '○', running: '', ok: '✓', warning: '⚠', failed: '✕' };

export function OnboardingSheet({ view }: { view: OnboardingView }) {
  const done = () => { if (!view.installing) send({ type: 'onboarding.done' }); };
  return (
    <Sheet label="Welcome to SAGE Talk" width={560} onCancel={done} id="onboarding">
      <div className="sheet-body compact">
        <header className="row welcome">
          <div className="app-mark" aria-hidden="true">S</div>
          <div>
            <h2>Welcome to SAGE Talk</h2>
            <p className="muted">Checking what the editor and the Claude pane need on this computer.</p>
          </div>
        </header>
        <div className="steps">
          {view.steps.map((s) => (
            <div key={s.kind}>
              <StepRow step={s} />
              {s.kind === 'browser' && <BrowserControls view={view} />}
            </div>
          ))}
        </div>
        <div>
          <h4>ⓘ About signing in to Claude</h4>
          <p className="muted">{view.loginCaveat}</p>
        </div>
      </div>
      <footer className="sheet-footer">
        {view.checking && <span className="spinner" aria-label="Checking" />}
        <span className="spacer" />
        <button type="button" disabled={view.checking || view.installing} onClick={() => send({ type: 'onboarding.recheck' })}>Check Again</button>
        <button type="button" className="primary" disabled={view.installing} onClick={done}>Done</button>
      </footer>
    </Sheet>
  );
}

function StepRow({ step }: { step: OnboardingStepView }) {
  return (
    <div className="step" data-id={`onboarding.${step.kind}`}>
      <span className={`step-icon status-${step.status}`} aria-label={step.status}>
        {step.status === 'running' ? <span className="spinner" /> : ICONS[step.status]}
      </span>
      <div>
        <div className="step-title">{step.title}</div>
        {step.detail !== '' && <div className="muted selectable">{step.detail}</div>}
      </div>
    </div>
  );
}

function BrowserControls({ view }: { view: OnboardingView }) {
  if (view.installing) {
    return (
      <div className="indent">
        <progress className="bar" max={1} value={view.installFraction ?? 0} />
        <div className="caption muted">{view.installMessage ?? ''}</div>
      </div>
    );
  }
  if (!view.canInstallBrowser) return null;
  return (
    <div className="indent">
      <button type="button" onClick={() => send({ type: 'onboarding.installBrowser' })}>Download Chromium (about 100 MB)</button>
    </div>
  );
}
