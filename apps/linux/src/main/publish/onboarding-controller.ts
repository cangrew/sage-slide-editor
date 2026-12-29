// The onboarding sheet on the app (TalkWindowModel+Onboarding.swift): shown on the first launch
// (never in the self-test) and from Help > Setup Assistant…. Its checks run in a short-lived
// sidecar of their own, located the way the talk's sidecar is.
import { OnboardingModel, ONBOARDING_COMPLETED_KEY, SidecarSetupService, type LocateResult } from '@sage/app-core/onboarding';
import { isExecutable, ProcessTransport, type SidecarConfiguration } from '@sage/app-core/process-transport';
import { SidecarClient } from '@sage/app-core/sidecar-client';
import type { KeyValueStore } from '@sage/app-core/platform';
import type { AppState } from '../../shared/state.ts';
import type { Store } from '../state/store.ts';
import { onboardingView } from './publish-view.ts';

export interface OnboardingDeps {
  /** The sidecar configuration (SidecarHost.configuration); throws the locator's message. */
  configuration: () => SidecarConfiguration;
  log: (text: string) => void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** An OnboardingModel whose checks start their own sidecar (also used by the self-test). */
export function makeOnboardingModel(deps: OnboardingDeps): OnboardingModel {
  let located: SidecarConfiguration | undefined;
  return new OnboardingModel({
    locate: (): LocateResult => {
      try {
        located = deps.configuration();
        return { ok: true, configuration: located };
      } catch (e) {
        located = undefined;
        return { ok: false, message: message(e) };
      }
    },
    // Always called right after a successful locate(), whose full configuration it launches.
    makeService: () => {
      const config = located;
      if (!config) throw new Error('The sidecar was not located.');
      const client = new SidecarClient({
        transport: () => new ProcessTransport(config),
        requestTimeoutMs: config.requestTimeoutMs,
        log: deps.log,
      });
      return new SidecarSetupService(client);
    },
    isExecutable,
  });
}

export interface OnboardingControllerOptions extends OnboardingDeps {
  store: Store<AppState>;
  settings: KeyValueStore;
  selfTesting: boolean;
}

export class OnboardingController {
  private model: OnboardingModel | undefined;
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly opts: OnboardingControllerOptions) {}

  /** Shows the sheet and starts its checks. */
  present(): void {
    const m = this.model ?? this.create();
    this.opts.store.patch('publish', { showingOnboarding: true, onboarding: onboardingView(m) });
    void m.run();
  }

  /** First launch on this computer (never in the self-test). */
  presentIfNeeded(): void {
    if (this.opts.selfTesting || this.opts.settings.get(ONBOARDING_COMPLETED_KEY) === true) return;
    this.present();
  }

  async recheck(): Promise<void> { await this.model?.run(); }

  async installBrowser(): Promise<void> { await this.model?.installBrowser(); }

  /** Done: never shown again on its own; its sidecar stops. */
  async finish(): Promise<void> {
    if (this.model?.state.installing) return;
    this.opts.settings.set(ONBOARDING_COMPLETED_KEY, true);
    this.opts.store.patch('publish', { showingOnboarding: false });
    await this.model?.close();
  }

  async shutdown(): Promise<void> {
    this.unsubscribe?.();
    await this.model?.close();
  }

  private create(): OnboardingModel {
    const m = makeOnboardingModel(this.opts);
    this.model = m;
    this.unsubscribe = m.subscribe(() => this.opts.store.patch('publish', { onboarding: onboardingView(m) }));
    return m;
  }
}
