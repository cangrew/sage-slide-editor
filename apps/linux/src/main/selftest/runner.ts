// SAGE_SELFTEST=<dir> runs the app without showing its window, opens SAGE_OPEN, exercises it
// and writes the same files as the Mac self-test (SelfTest.swift): result.txt with one PASS or
// FAIL line per check, holds.txt, canvas-<n>.png, edit.txt, ... then quits. It only ever draws
// the app's own web contents: no screen capture of any kind.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface SelfTestContext {
  out: string;
  check(ok: boolean, what: string): boolean;
  write(name: string, data: string | Buffer): void;
  log(text: string): void;
}

export type SelfTestStep = (ctx: SelfTestContext) => Promise<void>;

/**
 * A feature's self-test steps. `app` is the running App; `source` is the talk the self-test was
 * started on (steps that edit work on a temp copy of it). afterBoot steps run after the boot and
 * canvas snapshots (thumbnails, presenter, onboarding, Claude, materials, in that order), afterEdit
 * steps after the external-edit and edit round trips (publish, motion, themes).
 */
export interface FeatureSteps {
  afterBoot?: [string, (app: import('../app.ts').App, ctx: SelfTestContext, source: string) => Promise<void>][];
  afterEdit?: [string, (app: import('../app.ts').App, ctx: SelfTestContext, source: string) => Promise<void>][];
}

const POLL_MS = 50;

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Polls `cond` (which may be async) until it holds or `seconds` pass; true if it held. */
export async function waitFor(seconds: number, cond: () => boolean | Promise<boolean>): Promise<boolean> {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    try { if (await cond()) return true; } catch { /* not yet */ }
    await sleep(POLL_MS);
  }
  try { return await cond(); } catch { return false; }
}

export class SelfTestRun implements SelfTestContext {
  readonly results: string[] = [];

  constructor(readonly out: string, private readonly logger: (t: string) => void) {
    mkdirSync(out, { recursive: true });
  }

  check(ok: boolean, what: string): boolean {
    const line = `${ok ? 'PASS' : 'FAIL'} ${what}`;
    this.results.push(line);
    this.logger(`selftest: ${line}`);
    return ok;
  }

  write(name: string, data: string | Buffer): void {
    writeFileSync(join(this.out, name), data);
  }

  log(text: string): void { this.logger(`selftest: ${text}`); }

  get failures(): number { return this.results.filter((r) => r.startsWith('FAIL')).length; }

  /** Runs every step in order; a step that throws is one failed check, and the rest still run. */
  async run(steps: readonly [string, SelfTestStep][]): Promise<number> {
    for (const [name, step] of steps) {
      try { await step(this); } catch (e) { this.check(false, `${name}: threw ${e instanceof Error ? e.stack ?? e.message : String(e)}`); }
    }
    this.write('result.txt', this.results.join('\n') + '\n');
    this.logger(`selftest: done, ${this.failures} failures`);
    return this.failures;
  }
}
