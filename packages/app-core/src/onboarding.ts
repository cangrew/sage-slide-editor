// The first-run onboarding sheet's model (Phase 6, docs/packaging.md): is the Node runtime
// there, does the sidecar start, is Claude signed in (asked without a model call), is there a
// render browser (offer the download). Port of Onboarding.swift. UI-free so the step logic is
// unit-tested; the sheet itself lives in the renderer.

import type { JSONValue } from './json.ts';
import { tryDecode } from './json.ts';
import type { SidecarConfiguration, SidecarMode } from './process-transport.ts';
import type { SidecarClient } from './sidecar-client.ts';
import * as S from './setup-protocol.ts';

export type OnboardingStepKind = 'runtime' | 'sidecar' | 'claude' | 'browser';
export const ONBOARDING_STEP_KINDS: readonly OnboardingStepKind[] = ['runtime', 'sidecar', 'claude', 'browser'];

export type OnboardingStatus = 'pending' | 'running' | 'ok' | 'warning' | 'failed';

export interface OnboardingStep {
  kind: OnboardingStepKind;
  status: OnboardingStatus;
  title: string;
  detail: string;
}

/** What the onboarding sheet needs from a sidecar. */
export interface SetupService {
  check(auth: boolean): Promise<S.CheckResult>;
  installBrowser(progress: (p: S.ProgressParams) => void): Promise<S.InstallResult>;
  close(): Promise<void>;
}

const STOP_GRACE_MS = 2000;

/** A short-lived sidecar for the checks, separate from any talk's. */
export class SidecarSetupService implements SetupService {
  private progress: ((p: S.ProgressParams) => void) | undefined;
  private readonly unsubscribe: () => void;

  constructor(private readonly client: SidecarClient) {
    // One reader for the client's event stream for the service's lifetime.
    this.unsubscribe = client.subscribe((e) => {
      if (e.type !== 'notification' || e.method !== S.Notification.progress) return;
      const p = tryDecode(S.progressParamsSchema, e.params as JSONValue | undefined);
      if (p) this.progress?.(p);
    });
  }

  async check(auth: boolean): Promise<S.CheckResult> {
    this.client.start();
    return S.setupCheck(this.client, auth);
  }

  async installBrowser(progress: (p: S.ProgressParams) => void): Promise<S.InstallResult> {
    this.client.start();
    this.progress = progress;
    try {
      return await S.installBrowser(this.client);
    } finally {
      this.progress = undefined;
    }
  }

  async close(): Promise<void> {
    this.unsubscribe();
    await this.client.stop(STOP_GRACE_MS);
  }
}

/** Where the sidecar runs from: the mode, and the Node executable that starts it. */
export type SidecarSummary = Pick<SidecarConfiguration, 'mode' | 'executable'>;

export type LocateResult = { ok: true; configuration: SidecarSummary } | { ok: false; message: string };

export interface OnboardingState {
  steps: readonly OnboardingStep[];
  checking: boolean;
  installing: boolean;
  installFraction: number | undefined;
  installMessage: string | undefined;
  result: S.CheckResult | undefined;
  mode: SidecarMode | undefined;
  /** How long the sidecar took to answer its first check (ms). */
  startupMs: number | undefined;
}

export interface OnboardingOptions {
  /** Re-locates the sidecar for each run (the configuration may change after a fix). */
  locate: () => LocateResult;
  makeService: (configuration: SidecarSummary) => SetupService;
  /** True when the path is an executable file (fs access check, injected). */
  isExecutable: (path: string) => boolean;
  /** A millisecond clock (performance.now by default). */
  now?: () => number;
}

const TITLES: Record<OnboardingStepKind, string> = {
  runtime: 'Node runtime', sidecar: 'Sidecar', claude: 'Claude', browser: 'Render browser',
};

const pendingSteps = (): OnboardingStep[] => ONBOARDING_STEP_KINDS.map((kind) => ({ kind, status: 'pending', title: TITLES[kind], detail: '' }));

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class OnboardingModel {
  private current: OnboardingState = {
    steps: pendingSteps(), checking: false, installing: false, installFraction: undefined, installMessage: undefined,
    result: undefined, mode: undefined, startupMs: undefined,
  };
  private service: SetupService | undefined;
  private readonly listeners = new Set<() => void>();
  private readonly options: OnboardingOptions;

  constructor(options: OnboardingOptions) {
    this.options = options;
  }

  get state(): OnboardingState { return this.current; }
  get allGood(): boolean { return this.current.steps.every((s) => s.status === 'ok'); }
  get canInstallBrowser(): boolean { return (this.current.result?.browser.canInstall ?? false) && !this.current.installing; }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private update(patch: Partial<OnboardingState>): void {
    this.current = { ...this.current, ...patch };
    for (const l of [...this.listeners]) l();
  }

  private step(kind: OnboardingStepKind): OnboardingStep | undefined { return this.current.steps.find((s) => s.kind === kind); }

  private set(kind: OnboardingStepKind, status: OnboardingStatus, detail: string): void {
    this.update({ steps: this.current.steps.map((s) => (s.kind === kind ? { ...s, status, detail } : s)) });
  }

  private setAll(kinds: readonly OnboardingStepKind[], status: OnboardingStatus, detail: string): void {
    for (const k of kinds) this.set(k, status, detail);
  }

  /** Runs every check (the auth check takes a few seconds: it starts the Claude CLI, but sends it no message). */
  async run(): Promise<void> {
    if (this.current.checking) return;
    this.update({ checking: true });
    try {
      await this.runChecks();
    } finally {
      this.update({ checking: false });
    }
  }

  private async runChecks(): Promise<void> {
    this.update({ steps: pendingSteps(), result: undefined, startupMs: undefined });
    await this.service?.close();
    this.service = undefined;

    const located = this.options.locate();
    if (!located.ok) {
      this.set('runtime', 'failed', located.message);
      this.setAll(['sidecar', 'claude', 'browser'], 'failed', 'Needs the sidecar.');
      return;
    }
    const config = located.configuration;
    this.update({ mode: config.mode });
    if (!this.options.isExecutable(config.executable)) {
      this.set('runtime', 'failed', `No executable Node at ${config.executable}.`);
      this.setAll(['sidecar', 'claude', 'browser'], 'failed', 'Needs the Node runtime.');
      return;
    }
    this.set('runtime', 'running', config.executable);
    this.set('sidecar', 'running', 'Starting…');
    const svc = this.options.makeService(config);
    this.service = svc;
    const now = this.options.now ?? (() => performance.now());
    const t0 = now();
    try {
      const quick = await svc.check(false);
      this.update({ startupMs: Math.round(now() - t0) });
      this.apply(quick);
      this.set('claude', 'running', 'Asking the Claude CLI (no message is sent)…');
      this.apply(await svc.check(true));
    } catch (e) {
      this.set('sidecar', 'failed', `The sidecar did not start: ${messageOf(e)}`);
      for (const k of ['claude', 'browser'] as const) if (this.step(k)?.status !== 'ok') this.set(k, 'failed', 'Needs the sidecar.');
      if (this.step('runtime')?.status === 'running') this.set('runtime', 'warning', config.executable);
    }
  }

  /** Downloads the render browser with progress, then re-checks it. */
  async installBrowser(): Promise<void> {
    const svc = this.service;
    if (!svc || this.current.installing) return;
    this.update({ installing: true, installFraction: 0, installMessage: 'Starting the download' });
    this.set('browser', 'running', 'Downloading Chromium…');
    try {
      const r = await svc.installBrowser((p) => this.update({ installFraction: p.fraction, installMessage: p.message }));
      const res = this.current.result;
      if (res) this.update({ result: { ...res, browser: r.browser } });
      const [status, detail] = browserStep(r.browser);
      if (r.ok) this.set('browser', status, detail);
      else this.set('browser', 'failed', r.message ?? 'The download failed.');
    } catch (e) {
      this.set('browser', 'failed', `The download failed: ${messageOf(e)}`);
    } finally {
      this.update({ installing: false, installFraction: undefined });
    }
  }

  async close(): Promise<void> {
    await this.service?.close();
    this.service = undefined;
  }

  private apply(r: S.CheckResult): void {
    this.update({ result: r });
    const bundled = r.mode === 'bundled';
    this.set('runtime', 'ok', `Node ${r.node} (${bundled ? 'bundled with the app' : 'development'})`);
    const { startupMs } = this.current;
    const started = startupMs === undefined ? 'running' : `started in ${startupMs} ms`;
    if (r.problems.length === 0) {
      this.set('sidecar', 'ok', `${bundled ? `Bundled sidecar ${r.version}` : 'Development sidecar (packages/sidecar)'}, ${started}`);
    } else {
      this.set('sidecar', 'warning', `Started, but: ${r.problems.join('; ')}`);
    }
    if (r.auth) {
      const [status, detail] = authStep(r.auth);
      this.set('claude', status, detail);
    }
    const [status, detail] = browserStep(r.browser);
    this.set('browser', status, detail);
  }
}

export function authStep(a: S.AuthStatus): [OnboardingStatus, string] {
  switch (a.state) {
    case 'login': {
      const who = [a.account, a.organization].filter((x) => x !== undefined).join(', ');
      return ['ok', `Signed in${who === '' ? '' : ` as ${who}`}${a.plan === undefined ? '' : ` (${a.plan})`}.`];
    }
    case 'apiKey': return ['ok', `Using an API key${a.source === undefined ? '' : ` from ${a.source}`}.`];
    case 'external': return ['ok', a.message ?? `Using ${a.provider ?? 'a cloud provider'}.`];
    case 'none': return ['warning', 'Not signed in. Run `claude` in a terminal and use /login, or set ANTHROPIC_API_KEY for the app.'];
    case 'unknown': return ['warning', a.message ?? 'The Claude CLI could not be asked.'];
  }
}

export function browserStep(b: S.BrowserStatus): [OnboardingStatus, string] {
  switch (b.state) {
    case 'chrome': return ['ok', 'Google Chrome renders frames for Claude and exports.'];
    case 'installed': return ['ok', 'Chromium (downloaded) renders frames for Claude and exports.'];
    case 'missing':
      return ['warning', b.canInstall
        ? "Claude's frame previews and exports need a Chromium. Install Google Chrome, or download Chromium (about 100 MB) here."
        : 'No Chromium found. In the repository run `pnpm --filter @sage/render exec playwright install chromium`.'];
  }
}

/** The caveat from PLAN 6.4, shown on the sheet. */
export const LOGIN_CAVEAT = "SAGE Talk runs Claude through Anthropic's Agent SDK and reuses the Claude login on this computer "
  + "(the one `claude` uses), or an API key. Anthropic's terms say third-party products may not "
  + 'offer claude.ai login or subscription limits without approval: this is fine for your own '
  + 'copy on your own computer, but ask Anthropic before giving the app to anyone else, and use an '
  + 'API key for shared or distributed builds.';

/** Shown once per computer (and again from the app menu). */
export const ONBOARDING_COMPLETED_KEY = 'onboardingCompleted.v1';
