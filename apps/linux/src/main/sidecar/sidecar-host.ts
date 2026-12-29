// Owns the one sidecar process of the app window (SidecarSupervisor), started on first use.
// The supervisor's events fan out to every feature that subscribed, so the talk, Claude and
// publish controllers each see the notifications they care about.
import { SidecarLocator, type LocatorInput } from '@sage/app-core/sidecar-locator';
import { SidecarSupervisor, type SupervisorEvent } from '@sage/app-core/sidecar-supervisor';
import { rpcFault, type RequestHandler } from '@sage/app-core/sidecar-client';
import type { SidecarConfiguration } from '@sage/app-core/process-transport';
import { sidecarEnvironment, type AppDirs } from '../platform/app-dirs.ts';

export interface SidecarHostOptions {
  locator: LocatorInput;
  dirs: AppDirs;
  /** The sidecar's log text (stderr). */
  log: (text: string) => void;
  /** Tests inject a supervisor factory instead of launching node. */
  make?: (config: SidecarConfiguration) => SidecarSupervisor;
}

export class SidecarHost {
  private supervisor: SidecarSupervisor | undefined;
  private readonly listeners = new Set<(e: SupervisorEvent) => void>();
  private requestHandler: RequestHandler | undefined;
  private config: SidecarConfiguration | undefined;

  constructor(private readonly opts: SidecarHostOptions) {}

  get mode(): SidecarConfiguration['mode'] | null { return this.config?.mode ?? null; }
  get running(): boolean { return this.supervisor?.client.isRunning ?? false; }
  /** The running supervisor, if one was started. */
  get current(): SidecarSupervisor | undefined { return this.supervisor; }

  /** The configuration the locator finds, or why there is none. */
  configuration(): SidecarConfiguration {
    const found = SidecarLocator.configuration(this.opts.locator);
    if (!found.ok) throw new Error(found.message);
    return {
      ...found.config,
      env: sidecarEnvironment(this.opts.locator.environment, this.opts.dirs, found.config.mode === 'bundled'),
      stderr: this.opts.log,
    };
  }

  /** The supervisor, launching the sidecar the first time. Throws the locator's message. */
  async ensure(): Promise<SidecarSupervisor> {
    if (this.supervisor) return this.supervisor;
    const config = this.configuration();
    const sup = (this.opts.make ?? ((c) => SidecarSupervisor.fromConfiguration(c)))(config);
    sup.subscribe((e) => { for (const l of [...this.listeners]) l(e); });
    sup.client.setRequestHandler((method, params) => {
      if (!this.requestHandler) return Promise.reject(rpcFault(-32601, `method not found: ${method}`));
      return this.requestHandler(method, params);
    });
    this.config = config;
    this.supervisor = sup;
    await sup.start();
    return sup;
  }

  subscribe(listener: (e: SupervisorEvent) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Answers the sidecar's own requests (app.ask, app.state, app.goto). */
  setRequestHandler(handler: RequestHandler | undefined): void {
    this.requestHandler = handler;
  }

  async shutdown(): Promise<void> {
    const sup = this.supervisor;
    this.supervisor = undefined;
    await sup?.shutdown();
  }
}
