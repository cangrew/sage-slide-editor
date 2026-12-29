// The onboarding sheet's steps, against a fake sidecar.
import { describe, expect, it } from 'vitest';
import {
  OnboardingModel, SidecarSetupService, authStep, browserStep, LOGIN_CAVEAT, ONBOARDING_COMPLETED_KEY,
  type OnboardingStep, type SetupService, type SidecarConfiguration,
} from '../src/onboarding.ts';
import { SidecarClient, SidecarError } from '../src/sidecar-client.ts';
import * as S from '../src/setup-protocol.ts';
import { decodeMessage, notification } from '../src/rpc.ts';
import { FakeTransport } from './support/fake-transport.ts';
import { fixtureText, rpcDir } from './support/fixtures.ts';
import { join } from 'node:path';

class FakeService implements SetupService {
  authAsked = 0;
  fail: Error | undefined;
  install: S.InstallResult | undefined;
  closed = 0;
  constructor(public result: S.CheckResult) {}
  async check(auth: boolean): Promise<S.CheckResult> {
    if (this.fail) throw this.fail;
    if (auth) { this.authAsked += 1; return this.result; }
    const { auth: _drop, ...rest } = this.result;
    return rest;
  }
  async installBrowser(progress: (p: S.ProgressParams) => void): Promise<S.InstallResult> {
    for (const f of [0, 0.5, 1]) progress(S.progressParams(f, 'Downloading 90 MiB'));
    return this.install ?? { ok: false, message: 'no', browser: this.result.browser };
  }
  async close(): Promise<void> { this.closed += 1; }
}

const shell: S.BrowserStatus = { state: 'missing', path: '/as/ms-playwright/chromium_headless_shell-1248', canInstall: true };
const chrome: S.BrowserStatus = { state: 'chrome', path: '/usr/bin/google-chrome', canInstall: false };

function result(auth: S.AuthStatus, browser: S.BrowserStatus = chrome, problems: string[] = []): S.CheckResult {
  return { mode: 'bundled', version: 'v0.6.0', node: 'v24.22.2', nodePath: '/bin/sh', problems, claudeBinary: '/x/claude', talkc: '/x/talkc', browser, auth };
}

const config: SidecarConfiguration = { mode: 'bundled', executable: '/bin/sh' };

/** /bin/sh stands in for node: the model only checks that the executable exists. */
function model(svc: FakeService, over: Partial<ConstructorParameters<typeof OnboardingModel>[0]> = {}): OnboardingModel {
  let t = 1000;
  return new OnboardingModel({
    locate: () => ({ ok: true, configuration: config }),
    makeService: () => svc,
    isExecutable: () => true,
    now: () => (t += 12),
    ...over,
  });
}

describe('OnboardingModel', () => {
  it('passes when everything is fine', async () => {
    const svc = new FakeService(result({ state: 'login', account: 'k@x.io', organization: 'Lab', plan: 'Claude Max' }));
    const m = model(svc);
    const states: boolean[] = [];
    m.subscribe(() => states.push(m.state.checking));
    await m.run();
    const { steps } = m.state;
    expect(steps.map((s) => s.status)).toStrictEqual(['ok', 'ok', 'ok', 'ok']);
    expect(m.allGood && m.state.mode === 'bundled' && svc.authAsked === 1).toBe(true);
    expect(steps[0]!.detail).toBe('Node v24.22.2 (bundled with the app)');
    expect(steps[1]!.detail).toBe('Bundled sidecar v0.6.0, started in 12 ms');
    expect(steps[2]!.detail).toBe('Signed in as k@x.io, Lab (Claude Max).');
    expect(steps[3]!.detail.startsWith('Google Chrome')).toBe(true);
    expect(m.canInstallBrowser).toBe(false);
    expect(states[0]).toBe(true);
    expect(m.state.checking).toBe(false);
  });

  it('says development for a development sidecar', async () => {
    const r = { ...result({ state: 'login' }), mode: 'development' as const };
    const m = model(new FakeService(r), { locate: () => ({ ok: true, configuration: { mode: 'development', executable: '/usr/bin/node' } }) });
    await m.run();
    expect(m.state.steps[0]!.detail).toBe('Node v24.22.2 (development)');
    expect(m.state.steps[1]!.detail).toBe('Development sidecar (packages/sidecar), started in 12 ms');
  });

  it('treats not signed in and problems as warnings', async () => {
    const m = model(new FakeService(result({ state: 'none' }, chrome, ['talkc is missing from /x/bin'])));
    await m.run();
    expect(m.state.steps.map((s) => s.status)).toStrictEqual(['ok', 'warning', 'warning', 'ok']);
    expect(m.state.steps[1]!.detail).toBe('Started, but: talkc is missing from /x/bin');
    expect(m.state.steps[2]!.detail).toContain('/login');
    expect(m.state.steps[2]!.detail).toContain('in a terminal');
    expect(m.allGood).toBe(false);
  });

  it('offers a missing browser and installs it', async () => {
    const svc = new FakeService(result({ state: 'apiKey', source: 'ANTHROPIC_API_KEY' }, shell));
    const m = model(svc);
    await m.run();
    expect(m.state.steps[2]).toStrictEqual<OnboardingStep>({ kind: 'claude', status: 'ok', title: 'Claude', detail: 'Using an API key from ANTHROPIC_API_KEY.' });
    expect(m.state.steps[3]!.status).toBe('warning');
    expect(m.canInstallBrowser).toBe(true);
    svc.install = { ok: true, browser: { state: 'installed', path: shell.path!, canInstall: false } };
    const fractions: (number | undefined)[] = [];
    m.subscribe(() => fractions.push(m.state.installFraction));
    await m.installBrowser();
    expect(fractions).toContain(0.5);
    expect(m.state.steps[3]!.status).toBe('ok');
    expect(m.state.steps[3]!.detail.startsWith('Chromium (downloaded)')).toBe(true);
    expect(m.canInstallBrowser || m.state.installing || m.state.installFraction !== undefined).toBe(false);
    expect(m.state.result?.browser.state).toBe('installed');
    expect(m.allGood).toBe(true);
  });

  it('says why a failed install failed', async () => {
    const svc = new FakeService(result({ state: 'login' }, shell));
    const m = model(svc);
    await m.run();
    svc.install = { ok: false, message: 'The download failed (exit 1): offline', browser: shell };
    await m.installBrowser();
    expect(m.state.steps[3]).toStrictEqual<OnboardingStep>({ kind: 'browser', status: 'failed', title: 'Render browser', detail: 'The download failed (exit 1): offline' });
    expect(m.canInstallBrowser).toBe(true);
    svc.install = { ok: false, browser: shell };
    await m.installBrowser();
    expect(m.state.steps[3]!.detail).toBe('The download failed.');
    svc.installBrowser = () => Promise.reject(new Error('socket closed'));
    await m.installBrowser();
    expect(m.state.steps[3]!.detail).toBe('The download failed: socket closed');
    expect(m.state.installFraction).toBeUndefined();
  });

  it('ignores an install request without a service, or while installing', async () => {
    const svc = new FakeService(result({ state: 'login' }, shell));
    const m = model(svc);
    await m.installBrowser(); // not run yet
    expect(m.state.installing).toBe(false);
    await m.run();
    const first = m.installBrowser();
    await m.installBrowser(); // already installing
    await first;
    expect(m.state.installing).toBe(false);
  });

  it('reports a sidecar that does not start', async () => {
    const svc = new FakeService(result({ state: 'login' }));
    svc.fail = new SidecarError({ kind: 'launchFailed', reason: 'boom' });
    const m = model(svc);
    await m.run();
    expect(m.state.steps.map((s) => s.status)).toStrictEqual(['warning', 'failed', 'failed', 'failed']);
    expect(m.state.steps[1]!.detail).toContain('boom');
    expect(m.state.steps[0]!.detail).toBe('/bin/sh');
    await m.close();
    expect(svc.closed).toBe(1);
  });

  it('keeps earlier steps when only the auth check fails', async () => {
    const svc = new FakeService(result({ state: 'login' }));
    const m = model(svc);
    svc.check = async (auth) => {
      if (auth) throw new Error('cli gone');
      const { auth: _drop, ...rest } = svc.result;
      return rest;
    };
    await m.run();
    expect(m.state.steps.map((s) => s.status)).toStrictEqual(['ok', 'failed', 'failed', 'ok']);
  });

  it('reports no sidecar found', async () => {
    const m = model(new FakeService(result({ state: 'login' })), { locate: () => ({ ok: false, message: 'No SAGE repository found.' }) });
    await m.run();
    expect(m.state.steps.map((s) => s.status)).toStrictEqual(['failed', 'failed', 'failed', 'failed']);
    expect(m.state.steps[0]!.detail).toBe('No SAGE repository found.');
    expect(m.state.steps[1]!.detail).toBe('Needs the sidecar.');
  });

  it('reports a Node that is not executable', async () => {
    const m = model(new FakeService(result({ state: 'login' })), { isExecutable: () => false });
    await m.run();
    expect(m.state.steps[0]).toMatchObject({ status: 'failed', detail: 'No executable Node at /bin/sh.' });
    expect(m.state.steps[1]!.detail).toBe('Needs the Node runtime.');
  });

  it('closes the previous service on a re-run and ignores a run in progress', async () => {
    const svc = new FakeService(result({ state: 'login' }));
    const m = model(svc);
    await m.run();
    const second = m.run();
    await m.run(); // already checking
    await second;
    expect(svc.closed).toBe(1);
    expect(svc.authAsked).toBe(2);
  });
});

describe('wording', () => {
  it('describes auth and browser states', () => {
    expect(authStep({ state: 'external', provider: 'bedrock' })).toStrictEqual(['ok', 'Using bedrock.']);
    expect(authStep({ state: 'external' })).toStrictEqual(['ok', 'Using a cloud provider.']);
    expect(authStep({ state: 'external', message: 'via proxy' })).toStrictEqual(['ok', 'via proxy']);
    expect(authStep({ state: 'unknown', message: 'x' })).toStrictEqual(['warning', 'x']);
    expect(authStep({ state: 'unknown' })).toStrictEqual(['warning', 'The Claude CLI could not be asked.']);
    expect(authStep({ state: 'login' })).toStrictEqual(['ok', 'Signed in.']);
    expect(authStep({ state: 'apiKey' })).toStrictEqual(['ok', 'Using an API key.']);
    expect(browserStep({ state: 'missing', canInstall: false })[0]).toBe('warning');
    expect(browserStep({ state: 'missing', canInstall: false })[1]).toContain('playwright install chromium');
    expect(browserStep({ state: 'missing', canInstall: true })[1]).toContain('about 100 MB');
    expect(LOGIN_CAVEAT).toContain('ask Anthropic');
    expect(LOGIN_CAVEAT).toContain('this computer');
    expect(LOGIN_CAVEAT).not.toContain('Mac');
    expect(ONBOARDING_COMPLETED_KEY).toBe('onboardingCompleted.v1');
  });
});

describe('SidecarSetupService', () => {
  it('starts the sidecar, checks, and forwards download progress', async () => {
    const f = new FakeTransport();
    const dir = join(rpcDir, 'setup');
    const answer = (name: string) => decodeMessage(fixtureText(name, dir));
    f.onRequest = (req) => {
      if (req.method === 'app.shutdown') return [{ jsonrpc: '2.0', id: req.id!, result: {} }];
      if (req.method === 'setup.check') return [{ ...answer('setup.check.response.json'), id: req.id! }];
      if (req.method === 'setup.installBrowser') {
        return [notification('setup.progress', { ...S.progressParams(0.4, 'Downloading') }), notification('setup.progress', { bogus: true }), { ...answer('setup.installBrowser.response.json'), id: req.id! }];
      }
      return [];
    };
    const client = new SidecarClient({ transport: () => f });
    const svc = new SidecarSetupService(client);
    expect((await svc.check(false)).version).toBeTypeOf('string');
    expect(f.sent[0]).toMatchObject({ method: 'setup.check', params: { auth: false } });
    const seen: S.ProgressParams[] = [];
    expect((await svc.installBrowser((p) => seen.push(p))).ok).toBe(true);
    expect(seen).toStrictEqual([S.progressParams(0.4, 'Downloading')]);
    await svc.close();
    expect(client.isRunning).toBe(false);
  });
});
