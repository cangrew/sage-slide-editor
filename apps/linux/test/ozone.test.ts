import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { missingXWaylandFlag } from '../src/main/platform/ozone.ts';

const LAUNCHER = resolve(__dirname, '..', 'packaging', 'launcher.sh');
const WAYLAND = { WAYLAND_DISPLAY: 'wayland-1', DISPLAY: ':1', XDG_SESSION_TYPE: 'wayland' };
const X11 = { DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' };

/** Runs the launcher with exactly `env` (plus PATH) and returns its stdout. */
function launcher(args: string[], env: Record<string, string>): string {
  const r = spawnSync('sh', [LAUNCHER, ...args], { env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', ...env }, encoding: 'utf8' });
  expect(r.status).toBe(0);
  return r.stdout.trim();
}

describe('launcher.sh --print-ozone-flag', () => {
  it('asks for XWayland in a Wayland session that has XWayland', () => {
    expect(launcher(['--print-ozone-flag'], WAYLAND)).toBe('--ozone-platform=x11');
  });

  it('treats WAYLAND_DISPLAY alone as a Wayland session', () => {
    expect(launcher(['--print-ozone-flag'], { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' })).toBe('--ozone-platform=x11');
  });

  it('prints nothing in an X11 session', () => {
    expect(launcher(['--print-ozone-flag'], X11)).toBe('');
  });

  it('prints nothing when SAGE_OZONE=wayland opts out', () => {
    expect(launcher(['--print-ozone-flag'], { ...WAYLAND, SAGE_OZONE: 'wayland' })).toBe('');
  });

  it('stays on Wayland when XWayland is not running', () => {
    expect(launcher(['--print-ozone-flag'], { WAYLAND_DISPLAY: 'wayland-1', XDG_SESSION_TYPE: 'wayland' })).toBe('');
  });

  it('prints nothing without any display (CI, xvfb-less shells)', () => {
    expect(launcher(['--print-ozone-flag'], {})).toBe('');
  });
});

describe('launcher.sh as the packaged executable', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  /** A folder holding the launcher as sage-talk and a fake sage-talk.bin that echoes its args. */
  function packaged(): string {
    const dir = mkdtempSync(join(tmpdir(), 'sage-launcher-'));
    dirs.push(dir);
    copyFileSync(LAUNCHER, join(dir, 'sage-talk'));
    chmodSync(join(dir, 'sage-talk'), 0o755);
    writeFileSync(join(dir, 'sage-talk.bin'), '#!/bin/sh\nfor a in "$@"; do echo "[$a]"; done\n');
    chmodSync(join(dir, 'sage-talk.bin'), 0o755);
    return dir;
  }

  function run(dir: string, args: string[], env: Record<string, string>): string[] {
    const r = spawnSync(join(dir, 'sage-talk'), args, { env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', ...env }, encoding: 'utf8' });
    expect(r.status).toBe(0);
    return r.stdout.trim().split('\n').filter(Boolean);
  }

  it('puts the flag first and passes every argument through unchanged', () => {
    const dir = packaged();
    expect(run(dir, ['/talks/My Talk.talk', '--x'], WAYLAND)).toEqual(['[--ozone-platform=x11]', '[/talks/My Talk.talk]', '[--x]']);
  });

  it('adds nothing outside Wayland', () => {
    const dir = packaged();
    expect(run(dir, ['a b'], X11)).toEqual(['[a b]']);
  });

  it('keeps an explicit --ozone-platform from the user', () => {
    const dir = packaged();
    expect(run(dir, ['--ozone-platform=wayland'], WAYLAND)).toEqual(['[--ozone-platform=wayland]']);
  });

  it('runs with no arguments at all', () => {
    const dir = packaged();
    expect(run(dir, [], X11)).toEqual([]);
  });
});

describe('missingXWaylandFlag', () => {
  it('flags a Wayland launch that skipped the launcher', () => {
    expect(missingXWaylandFlag(WAYLAND, ['electron', 'out/main/index.js'], 'linux')).toBe(true);
  });

  it('is satisfied by the launcher flag', () => {
    expect(missingXWaylandFlag(WAYLAND, ['sage-talk.bin', '--ozone-platform=x11'], 'linux')).toBe(false);
  });

  it('accepts the two-word form of the switch', () => {
    expect(missingXWaylandFlag(WAYLAND, ['sage-talk.bin', '--ozone-platform', 'x11'], 'linux')).toBe(false);
  });

  it('respects SAGE_OZONE=wayland', () => {
    expect(missingXWaylandFlag({ ...WAYLAND, SAGE_OZONE: 'wayland' }, ['x'], 'linux')).toBe(false);
  });

  it('ignores X11 sessions, missing XWayland and other platforms', () => {
    expect(missingXWaylandFlag(X11, ['x'], 'linux')).toBe(false);
    expect(missingXWaylandFlag({ WAYLAND_DISPLAY: 'wayland-1' }, ['x'], 'linux')).toBe(false);
    expect(missingXWaylandFlag(WAYLAND, ['x'], 'darwin')).toBe(false);
  });
});
