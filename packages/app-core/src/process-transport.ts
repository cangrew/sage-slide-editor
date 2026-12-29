// Runs the sidecar as a child process with stdio pipes (the ProcessTransport and
// SidecarConfiguration parts of SidecarClient.swift).

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import { constants as osConstants } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_REQUEST_TIMEOUT_MS, SidecarError, type SidecarTermination, type SidecarTransport, type TransportEvent } from './sidecar-client.ts';

/** How the sidecar was located (shown by the onboarding sheet). */
export type SidecarMode = 'development' | 'bundled' | 'custom';

export interface SidecarConfiguration {
  executable: string;
  args: string[];
  cwd?: string;
  /** Absent inherits the app's environment. */
  env?: Record<string, string>;
  requestTimeoutMs: number;
  /** Receives the sidecar's stderr (log text). Absent passes it through to the app's stderr. */
  stderr?: (text: string) => void;
  mode: SidecarMode;
}

/**
 * Paths inside the packaged app's resources folder (Electron `process.resourcesPath`): the
 * vendored Node runtime and the esbuild bundle of the sidecar.
 */
export const Bundled = {
  node: 'node/bin/node',
  sidecarDir: 'sidecar',
  /** Relative to `sidecarDir`. */
  entry: 'dist/main.mjs',
  manifest: 'manifest.json',
} as const;

export function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** `resources` holds a complete bundled sidecar (node, entry, manifest). */
export function bundledPresent(resources: string | undefined): boolean {
  if (resources === undefined) return false;
  const side = join(resources, Bundled.sidecarDir);
  return isExecutable(join(resources, Bundled.node)) && existsSync(join(side, Bundled.entry)) && existsSync(join(side, Bundled.manifest));
}

/**
 * Development launch: `node --import tsx src/main.ts` in `<repo>/packages/sidecar` (tsx
 * resolves from that package's node_modules).
 */
export function developmentConfiguration(repoRoot: string, node: string): SidecarConfiguration {
  return {
    executable: node, args: ['--import', 'tsx', 'src/main.ts'], cwd: join(repoRoot, 'packages/sidecar'),
    requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS, mode: 'development',
  };
}

/**
 * Packaged app: the vendored `resources/node/bin/node` running `resources/sidecar/dist/main.mjs`
 * with cwd `resources/sidecar`. The sidecar finds its engine, plugin, talkc and browser from its
 * own location, so nothing outside the app is needed.
 */
export function bundledConfiguration(resources: string): SidecarConfiguration {
  const side = join(resources, Bundled.sidecarDir);
  return {
    executable: join(resources, Bundled.node), args: [join(side, Bundled.entry)], cwd: side,
    requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS, mode: 'bundled',
  };
}

function signalNumber(name: NodeJS.Signals | null): number {
  return name ? (osConstants.signals[name] ?? 0) : 0;
}

export class ProcessTransport implements SidecarTransport {
  private readonly config: SidecarConfiguration;
  private child: ChildProcessWithoutNullStreams | undefined;
  private exited = false;

  constructor(config: SidecarConfiguration) {
    this.config = config;
  }

  get pid(): number | undefined { return this.child?.pid; }

  start(sink: (e: TransportEvent) => void): void {
    const { executable, args, cwd, env, stderr } = this.config;
    if (!isExecutable(executable)) {
      throw new SidecarError({ kind: 'launchFailed', reason: `${executable}: not an executable file` });
    }
    const child = spawn(executable, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdout.on('data', (chunk: Buffer) => sink({ type: 'data', chunk: new Uint8Array(chunk) }));
    child.stderr.on('data', (chunk: Buffer) => (stderr ? stderr(chunk.toString('utf8')) : process.stderr.write(chunk)));
    child.stdin.on('error', () => undefined); // a write to a dead sidecar fails in send, not as a crash
    let closed = false;
    const close = (termination: SidecarTermination) => {
      if (closed) return;
      closed = true;
      this.exited = true;
      sink({ type: 'closed', termination });
    };
    // 'close' fires once stdout reached EOF and the process exited: the CloseLatch of the Swift app.
    child.on('close', (code, signal) => close(signal
      ? { reason: 'uncaughtSignal', status: signalNumber(signal), expected: false }
      : { reason: 'exit', status: code ?? 0, expected: false }));
    child.on('error', () => close({ reason: 'exit', status: 127, expected: false }));
    this.child = child;
  }

  send(line: string): void {
    const c = this.child;
    if (!c || this.exited || !c.stdin.writable) throw new SidecarError({ kind: 'notRunning' });
    c.stdin.write(line);
  }

  closeInput(): void {
    this.child?.stdin.end();
  }

  terminate(force: boolean): void {
    if (!this.child || this.exited) return;
    this.child.kill(force ? 'SIGKILL' : 'SIGTERM');
  }
}
