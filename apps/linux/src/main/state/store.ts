// An immutable state container: every update produces a new object and listeners get the new
// state. Pushes to windows are coalesced to one per microtask, so a burst of updates (an open
// sets several slices) reaches the renderer as one message.

export type Listener<S> = (state: S) => void;

export class Store<S extends object> {
  private current: S;
  private readonly listeners = new Set<Listener<S>>();
  private scheduled = false;

  constructor(initial: S) {
    this.current = initial;
  }

  get state(): S {
    return this.current;
  }

  /** Replaces the state with `next(state)`; a function that returns the same object changes nothing. */
  update(next: (state: S) => S): void {
    const value = next(this.current);
    if (value === this.current) return;
    this.current = value;
    this.schedule();
  }

  /** Shallow-merges one slice: `patch('playback', { t: 3 })`. */
  patch<K extends keyof S>(key: K, part: Partial<S[K]>): void {
    this.update((s) => ({ ...s, [key]: { ...s[key], ...part } }));
  }

  set<K extends keyof S>(key: K, value: S[K]): void {
    this.update((s) => (s[key] === value ? s : { ...s, [key]: value }));
  }

  subscribe(listener: Listener<S>): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Delivers pending changes now (tests, and before quitting). */
  flush(): void {
    this.scheduled = false;
    for (const l of [...this.listeners]) {
      // One failing listener must not stop the others (the windows would miss the state);
      // its error is rethrown on its own so it is still reported.
      try { l(this.current); } catch (e) { queueMicrotask(() => { throw e; }); }
    }
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => { if (this.scheduled) this.flush(); });
  }
}
