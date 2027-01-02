// The self-test's order (SelfTest.swift runSteps): boot and snapshots; then each feature's
// afterBoot steps (thumbnails, presenter, onboarding, Claude, materials); the external-edit and
// edit round trips; then afterEdit steps (publish, themes).
import type { App } from '../app.ts';
import { SelfTestRun, type FeatureSteps, type SelfTestStep } from './runner.ts';
import { bootStep, roundTripStep } from './steps-canvas.ts';
import { convertArrowStep, editPointsStep, editRoundTripStep } from './steps-editing.ts';
import { thumbsSteps } from './steps-thumbs.ts';
import { claudeSteps } from './steps-claude.ts';
import { themesSteps } from './steps-themes.ts';
import { publishSteps } from './steps-publish.ts';
import { presentSteps } from './steps-present.ts';

const FEATURES: FeatureSteps[] = [thumbsSteps, presentSteps, publishSteps, claudeSteps, themesSteps];

export async function runSelfTest(app: App, out: string): Promise<number> {
  const run = new SelfTestRun(out, app.opts.log);
  let source = '';
  const beatFormat = () => !!source && app.store.state.document.talk?.kind === 'beatFormat';
  const group = (key: keyof FeatureSteps): [string, SelfTestStep][] =>
    FEATURES.flatMap((f) => (f[key] ?? []).map(([name, step]): [string, SelfTestStep] => [name, (ctx) => step(app, ctx, source)]));
  return run.run([
    ['boot', async (ctx) => { await bootStep(app, ctx); source = app.store.state.document.talk?.root ?? ''; }],
    ...group('afterBoot'),
    ['round trip', async (ctx) => { if (beatFormat()) await roundTripStep(app, ctx); }],
    ['edit', async (ctx) => { if (beatFormat()) await editRoundTripStep(app, ctx, source); }],
    ['edit points', async (ctx) => { if (beatFormat()) await editPointsStep(app, ctx, source); }],
    ['convert arrow', async (ctx) => { if (beatFormat()) await convertArrowStep(app, ctx, source); }],
    ...group('afterEdit'),
  ]);
}
