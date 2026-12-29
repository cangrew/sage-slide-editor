// The self-test's order (SelfTest.swift runSteps). Later phases add their steps here.
import type { App } from '../app.ts';
import { SelfTestRun } from './runner.ts';
import { bootStep, roundTripStep } from './steps-canvas.ts';
import { editRoundTripStep } from './steps-editing.ts';

export async function runSelfTest(app: App, out: string): Promise<number> {
  const run = new SelfTestRun(out, app.opts.log);
  let source = '';
  return run.run([
    ['boot', async (ctx) => { await bootStep(app, ctx); source = app.store.state.document.talk?.root ?? ''; }],
    ['round trip', async (ctx) => { if (app.store.state.document.talk?.kind === 'beatFormat') await roundTripStep(app, ctx); }],
    ['edit', async (ctx) => { if (source && app.store.state.document.talk?.kind === 'beatFormat') await editRoundTripStep(app, ctx, source); }],
  ]);
}
