import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { notification } from '../src/rpc.ts';
import { SidecarClient } from '../src/sidecar-client.ts';
import { RestartPolicy, SidecarSupervisor, type SupervisorEvent } from '../src/sidecar-supervisor.ts';
import { SidecarLocator, findNode } from '../src/sidecar-locator.ts';
import { Bundled, bundledPresent } from '../src/process-transport.ts';
import { schemas } from '../src/sidecar-protocol.ts';
import { FakeFactory, scriptedSidecar, sleep, until } from './support/fake-transport.ts';
import { tempDir, write } from './support/temp.ts';

const crash = { reason: 'uncaughtSignal', status: 9, expected: false } as const;

function watch(s: SidecarSupervisor): SupervisorEvent[] {
  const events: SupervisorEvent[] = [];
  s.subscribe((e) => events.push(e));
  return events;
}

function supervised() {
  const f = new FakeFactory((t) => (t.onRequest = scriptedSidecar));
  const sup = new SidecarSupervisor(new SidecarClient({ transport: f.make }));
  return { f, sup, log: watch(sup) };
}

describe('SidecarSupervisor', () => {
  it('policy restarts only unexpected exits within budget', () => {
    const p = new RestartPolicy();
    expect(p.maxRestarts).toBe(1);
    expect(p.shouldRestart(crash, 0)).toBe(true);
    expect(p.shouldRestart(crash, 1)).toBe(false);
    expect(p.shouldRestart({ reason: 'exit', status: 0, expected: true }, 0)).toBe(false);
    expect(new RestartPolicy(3).shouldRestart(crash, 2)).toBe(true);
  });

  it('restarts once after a crash and reopens the talk', async () => {
    const { f, sup, log } = supervised();
    const opened = await sup.open('/t');
    expect(opened.kind).toBe('beatFormat');
    f.last.exit(crash);
    await until(() => log.length >= 2);
    expect(log[0]).toStrictEqual({ type: 'crashed', termination: crash, willRestart: true });
    const restarted = log[1];
    expect(restarted?.type === 'restarted' && restarted.result?.holds?.length).toBe(1);
    expect(f.transports.length).toBe(2);
    expect(f.last.sent.map((m) => m.method)).toStrictEqual(['talk.open']);
    expect(sup.restartCount).toBe(1);
    expect((await sup.client.ping()).pong).toBe(true);
  });

  it('gives up after a second crash', async () => {
    const { f, sup, log } = supervised();
    await sup.open('/t');
    f.last.exit(crash);
    await until(() => log.length >= 2);
    f.last.exit(crash);
    await until(() => log.length >= 4);
    expect(log[2]).toStrictEqual({ type: 'crashed', termination: crash, willRestart: false });
    expect(log[3]).toStrictEqual({ type: 'failed', message: 'The sidecar stopped (signal 9).' });
    expect(f.transports.length).toBe(2);
    expect(sup.client.isRunning).toBe(false);
  });

  it('reports a restart that fails', async () => {
    let launches = 0;
    const f = new FakeFactory((t) => {
      launches += 1;
      t.onRequest = scriptedSidecar;
      if (launches === 2) t.start = () => { throw new Error('no node'); };
    });
    const sup = new SidecarSupervisor(new SidecarClient({ transport: f.make }));
    const log = watch(sup);
    await sup.start();
    f.last.exit(crash);
    await until(() => log.length >= 2);
    expect(log[1]).toStrictEqual({ type: 'failed', message: 'The sidecar could not be restarted: no node' });
  });

  it('forwards notifications', async () => {
    const { f, sup, log } = supervised();
    await sup.start();
    await sup.start(); // idempotent
    f.last.emit(notification('talk.built', { ok: true, diagnostics: [], ms: 3, trigger: 'change' }));
    expect(log.length).toBe(1);
    const e = log[0]!;
    expect(e.type).toBe('notification');
    if (e.type === 'notification') {
      expect(e.method).toBe('talk.built');
      expect(schemas.builtParams.parse(e.params).trigger).toBe('change');
    }
  });

  it('shutdown stops without restarting', async () => {
    const { f, sup, log } = supervised();
    await sup.start();
    await sup.shutdown();
    expect(f.last.sent.map((m) => m.method)).toStrictEqual(['app.shutdown']);
    expect(f.last.inputClosed).toBe(true);
    expect(sup.client.isRunning).toBe(false);
    await sleep(50);
    expect(log).toStrictEqual([]);
    expect(f.transports.length).toBe(1);
  });
});

function repo(base: string, name: string): string {
  const r = join(base, name);
  write(join(r, 'packages/sidecar/src/main.ts'));
  return r;
}

function executable(path: string, text = '#!/bin/sh\n'): string {
  write(path, text);
  chmodSync(path, 0o755);
  return path;
}

describe('SidecarLocator', () => {
  it('prefers the environment, then the baked path, then the folders above the executable', () => {
    const base = tempDir();
    const envRepo = repo(base, 'env'), bakedRepo = repo(base, 'baked');
    const resources = join(base, 'resources');
    write(join(resources, SidecarLocator.repoPathResource), bakedRepo + '\n');

    expect(SidecarLocator.repoRoot({ environment: { SAGE_REPO: envRepo }, resources })).toBe(envRepo);
    expect(SidecarLocator.repoRoot({ environment: {}, resources })).toBe(bakedRepo);
    // A stale env var falls through to the baked path.
    expect(SidecarLocator.repoRoot({ environment: { SAGE_REPO: '/nope' }, resources })).toBe(bakedRepo);
    // Development: Electron's binary sits under node_modules inside the repo.
    const exe = join(envRepo, 'node_modules/.pnpm/electron@39/node_modules/electron/dist/electron');
    expect(SidecarLocator.repoRoot({ environment: {}, executable: exe })).toBe(envRepo);
    expect(SidecarLocator.repoRoot({ environment: {} })).toBeUndefined();
    // An empty baked file is ignored.
    write(join(resources, SidecarLocator.repoPathResource), '  \n');
    expect(SidecarLocator.repoRoot({ environment: {}, resources })).toBeUndefined();
  });

  it('finds node from the environment, then the baked path', () => {
    expect(SidecarLocator.node({ environment: { SAGE_NODE: '/bin/sh' } })).toBe('/bin/sh');
    const resources = tempDir();
    const baked = executable(join(resources, 'bin/node'));
    write(join(resources, SidecarLocator.nodePathResource), baked);
    expect(SidecarLocator.node({ environment: { SAGE_NODE: '/nope' }, resources })).toBe(baked);
  });

  it('findNode searches PATH, then ~/.local/bin, nvm, fnm and the system folders', () => {
    const home = tempDir();
    const onPath = executable(join(home, 'p/node'));
    expect(findNode({ PATH: `:${join(home, 'p')}` }, home)).toBe(onPath);
    const empty = { PATH: '' };
    const sysFallback = findNode(empty, home);
    expect(sysFallback === undefined || sysFallback.startsWith('/usr/')).toBe(true);

    executable(join(home, '.nvm/versions/node/v9.11.0/bin/node'));
    const nvm24 = executable(join(home, '.nvm/versions/node/v24.2.0/bin/node'));
    mkdirSync(join(home, '.nvm/versions/node/v10.0.0/bin'), { recursive: true }); // no node inside
    expect(findNode(empty, home)).toBe(nvm24);
    const fnm = executable(join(home, '.local/share/fnm/aliases/default/bin/node'));
    expect(findNode({ ...empty, FNM_MULTISHELL_PATH: join(home, '.local/share/fnm/aliases/default') }, home)).toBe(nvm24);
    expect(findNode({ ...empty, NVM_BIN: join(home, 'none') }, tempDir())).not.toBe(fnm);
    const local = executable(join(home, '.local/bin/node'));
    expect(findNode(empty, home)).toBe(local);
    const nvmBin = executable(join(home, 'nvmbin/node'));
    expect(findNode({ PATH: '', NVM_BIN: join(home, 'nvmbin') }, tempDir())).toBe(nvmBin);
    const fnmOnly = tempDir();
    const fnmNode = executable(join(fnmOnly, '.local/share/fnm/aliases/default/bin/node'));
    expect(findNode(empty, fnmOnly)).toBe(fnmNode);
  });

  it('prefers the bundled sidecar', () => {
    const base = tempDir();
    const resources = join(base, 'sage-talk/resources');
    const side = join(resources, Bundled.sidecarDir);
    write(join(side, Bundled.entry));
    const node = join(resources, Bundled.node);
    write(node, '#!/bin/sh\n');

    // Not executable, no manifest: not a bundle.
    expect(bundledPresent(resources)).toBe(false);
    chmodSync(node, 0o755);
    expect(bundledPresent(resources)).toBe(false);
    write(join(side, Bundled.manifest), '{}');
    expect(bundledPresent(resources)).toBe(true);
    expect(bundledPresent(undefined)).toBe(false);

    const r = SidecarLocator.configuration({ environment: { PATH: '' }, resources });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.mode).toBe('bundled');
    expect(r.config.executable).toBe(node);
    expect(r.config.args).toStrictEqual([join(side, Bundled.entry)]);
    expect(r.config.cwd).toBe(side);
    expect(r.config.env).toBeUndefined();

    // A stale SAGE_REPO does not pull a packaged app out of its bundle.
    expect(SidecarLocator.usesBundle({ environment: { SAGE_REPO: '/nope' }, resources })).toBe(true);
    const checkout = repo(base, 'checkout');
    const dev = SidecarLocator.configuration({ environment: { SAGE_REPO: checkout, SAGE_NODE: '/bin/sh' }, resources });
    expect(dev.ok && dev.config.mode).toBe('development');
    expect(dev.ok && dev.config.cwd).toBe(join(checkout, 'packages/sidecar'));
    expect(dev.ok && dev.config.args).toStrictEqual(['--import', 'tsx', 'src/main.ts']);
  });

  it('says what is missing', () => {
    const none = SidecarLocator.configuration({ environment: { PATH: '' } });
    expect(none).toStrictEqual({ ok: false, error: 'noRepo', message: SidecarLocator.describe('noRepo') });
    const checkout = repo(tempDir(), 'r');
    const noNode = SidecarLocator.configuration({ environment: { SAGE_REPO: checkout, PATH: '' }, home: tempDir(), systemDirs: [] });
    expect(noNode.ok === false && noNode.error).toBe('noNode');
    expect(SidecarLocator.describe('noNode')).toContain('SAGE_NODE');
    expect(SidecarLocator.describe('noRepo')).toContain('SAGE_REPO');
  });
});
