// Publish, export, site staging, settings and onboarding (Phase 7).
// This feature's self-test steps (see selftest/index.ts for where each group runs):
// onboarding after boot (SelfTestOnboarding.swift), publish and export after the edit round
// trip (SelfTestPublish.swift, in steps-publish-run.ts).
import type { App } from '../app.ts';
import { makeOnboardingModel } from '../publish/onboarding-controller.ts';
import { onboardingView } from '../publish/publish-view.ts';
import type { FeatureSteps, SelfTestContext } from './runner.ts';
import { captureSheet } from './steps-publish-support.ts';
import { publishStep } from './steps-publish-run.ts';

/**
 * The first-run checks against a real sidecar of their own (the one the app would use),
 * including the Claude account check, which starts the Claude CLI but never sends it a message.
 * Never downloads the browser. Writes onboarding.txt (each step's status and detail, the mode,
 * the browser and auth states) and onboarding.png (the sheet). SAGE_SELFTEST_EXPECT_MODE=
 * bundled|development makes the mode a checked expectation.
 */
async function onboardingStep(app: App, ctx: SelfTestContext): Promise<void> {
  const m = makeOnboardingModel({ configuration: () => app.sidecar.configuration(), log: app.debug });
  try {
    await m.run();
    const s = m.state, r = s.result;
    const lines = [
      ...s.steps.map((x) => `${x.kind} ${x.status}: ${x.detail}`),
      `mode ${s.mode ?? '-'}`,
      `sidecar startup ${s.startupMs === undefined ? '-' : `${s.startupMs} ms`}`,
      `browser ${r?.browser.state ?? '-'} ${r?.browser.path ?? ''}`,
      `auth ${r?.auth?.state ?? '-'}`,
      `talkc ${r?.talkc ?? '-'}`,
      `claude ${r?.claudeBinary ?? '-'}`,
    ];
    ctx.write('onboarding.txt', lines.join('\n') + '\n');

    const step = (k: string) => s.steps.find((x) => x.kind === k);
    ctx.check(step('runtime')?.status === 'ok', `onboarding: Node runtime (${step('runtime')?.detail ?? '-'})`);
    ctx.check(step('sidecar')?.status === 'ok', `onboarding: sidecar started with nothing missing (${step('sidecar')?.detail ?? '-'})`);
    const want = app.opts.env['SAGE_SELFTEST_EXPECT_MODE'];
    if (want) {
      ctx.check(s.mode === want && r?.mode === want, `onboarding: the sidecar runs in ${want} mode (app ${s.mode ?? '-'}, sidecar ${r?.mode ?? '-'})`);
    }
    // Signed in or not depends on the computer; what matters is that the CLI answered.
    const auth = r?.auth?.state;
    ctx.check(auth !== undefined && auth !== 'unknown', `onboarding: Claude auth state reported without a model call (${auth ?? 'none'}: ${step('claude')?.detail ?? '-'})`);
    const b = r?.browser;
    ctx.check(!!b && (b.state !== 'missing' || b.canInstall || s.mode !== 'bundled'),
      `onboarding: render browser ${b?.state ?? '-'}${b?.state === 'missing' ? ', offered for download' : ''}`);

    // The sheet, shown in the hidden talk window for its picture only.
    app.store.patch('publish', { showingOnboarding: true, onboarding: onboardingView(m) });
    ctx.check(await captureSheet(app, ctx, 'onboarding', 'onboarding.png'), 'onboarding: the sheet shows the checks');
  } finally {
    app.store.patch('publish', { showingOnboarding: false, onboarding: null });
    await m.close();
  }
}

export const publishSteps: FeatureSteps = {
  afterBoot: [['onboarding', (app, ctx) => onboardingStep(app, ctx)]],
  afterEdit: [['publish', (app, ctx, source) => publishStep(app, ctx, source)]],
};
