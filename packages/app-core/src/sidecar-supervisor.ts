// The app's owner of the sidecar process (PLAN 2, 6.1; port of SidecarSupervisor.swift):
// launches it through SidecarClient, forwards its notifications, restarts it once if it crashes
// (re-opening the talk), and shuts it down when the app quits.

import type { JSONValue } from './json.ts';
import { SidecarClient, SidecarError, type SidecarEvent, type SidecarTermination } from './sidecar-client.ts';
import { ProcessTransport, type SidecarConfiguration } from './process-transport.ts';
import type { OpenResult } from './sidecar-protocol.ts';

/** When to restart a sidecar that exited on its own. */
export class RestartPolicy {
  /**
   * Automatic restarts allowed over the supervisor's lifetime. One by default: a sidecar that
   * crashes twice has a real problem, and a crash loop would hide it.
   */
  readonly maxRestarts: number;

  constructor(maxRestarts = 1) {
    this.maxRestarts = maxRestarts;
  }

  shouldRestart(term: SidecarTermination, restartsSoFar: number): boolean {
    return !term.expected && restartsSoFar < this.maxRestarts;
  }
}

export type SupervisorEvent =
  | { type: 'notification'; method: string; params: JSONValue | undefined }
  /** The sidecar exited unexpectedly. */
  | { type: 'crashed'; termination: SidecarTermination; willRestart: boolean }
  /** A restart succeeded; carries the re-opened talk, if one was open. */
  | { type: 'restarted'; result: OpenResult | undefined }
  /** The sidecar is gone for good (restart budget spent, or the restart failed). */
  | { type: 'failed'; message: string };

const SHUTDOWN_GRACE_MS = 2_000;

export class SidecarSupervisor {
  readonly client: SidecarClient;
  private readonly policy: RestartPolicy;
  private readonly listeners = new Set<(e: SupervisorEvent) => void>();
  private restarts = 0;
  private shuttingDown = false;
  private unsubscribe: (() => void) | undefined;

  constructor(client: SidecarClient, policy: RestartPolicy = new RestartPolicy()) {
    this.client = client;
    this.policy = policy;
  }

  static fromConfiguration(config: SidecarConfiguration, policy?: RestartPolicy): SidecarSupervisor {
    const client = new SidecarClient({ transport: () => new ProcessTransport(config), requestTimeoutMs: config.requestTimeoutMs });
    return new SidecarSupervisor(client, policy);
  }

  get restartCount(): number { return this.restarts; }

  subscribe(listener: (e: SupervisorEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Launches the sidecar (no-op when it is running) and starts watching it. */
  async start(): Promise<void> {
    this.unsubscribe ??= this.client.subscribe((e) => void this.handle(e));
    this.client.start();
  }

  async open(talk: string): Promise<OpenResult> {
    await this.start();
    return this.client.open(talk);
  }

  /** Stops the sidecar for good (app quit). Waits up to a few seconds. */
  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    await this.client.stop(SHUTDOWN_GRACE_MS);
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  private emit(e: SupervisorEvent): void {
    for (const l of [...this.listeners]) l(e);
  }

  private async handle(e: SidecarEvent): Promise<void> {
    if (e.type === 'notification') {
      this.emit({ type: 'notification', method: e.method, params: e.params });
      return;
    }
    if (e.type !== 'terminated' || this.shuttingDown || e.termination.expected) return;
    const term = e.termination;
    const again = this.policy.shouldRestart(term, this.restarts);
    this.emit({ type: 'crashed', termination: term, willRestart: again });
    if (!again) {
      this.emit({ type: 'failed', message: new SidecarError({ kind: 'terminated', termination: term }).message });
      return;
    }
    this.restarts += 1;
    try {
      this.emit({ type: 'restarted', result: await this.client.restart() });
    } catch (err) {
      this.emit({ type: 'failed', message: `The sidecar could not be restarted: ${err instanceof Error ? err.message : String(err)}` });
    }
  }
}
