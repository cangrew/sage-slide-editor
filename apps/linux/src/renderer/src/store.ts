// The renderer's view of the main process's AppState: one subscription, read with a hook.
import { useSyncExternalStore } from 'react';
import { initialState, type AppState } from '../../shared/state.ts';
import type { Command } from '../../shared/commands.ts';

let current: AppState = initialState;
let boot: AppState | undefined;
const listeners = new Set<() => void>();

function set(next: AppState): void {
  boot ??= next;
  current = next;
  for (const l of [...listeners]) l();
}

void window.sage.getState().then(set);
window.sage.onState(set);

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The Ask Claude count main had when this renderer loaded (undefined until main answers). */
export function bootFocusRequest(): number | undefined {
  return boot?.claude.focusRequest;
}

export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, () => current);
}

/** Sends a command; a failure is reported in the error banner by the main process. */
export function send(cmd: Command): void {
  void window.sage.command(cmd);
}
