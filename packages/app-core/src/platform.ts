// Platform seams. The Swift app reads paths from FileManager and persists settings in
// UserDefaults; here both are injected, so the models run unchanged in Electron's main process
// and in tests.

/** A string key-value store (Swift UserDefaults). Values are JSON-encodable. */
export interface KeyValueStore {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  remove(key: string): void;
}

/** An in-memory KeyValueStore (tests, or a session that persists nothing). */
export function memoryStore(initial: Record<string, unknown> = {}): KeyValueStore & { snapshot(): Record<string, unknown> } {
  let data: Record<string, unknown> = { ...initial };
  return {
    get: (key) => data[key],
    set: (key, value) => { data = { ...data, [key]: value }; },
    remove: (key) => { data = Object.fromEntries(Object.entries(data).filter(([k]) => k !== key)); },
    snapshot: () => ({ ...data }),
  };
}

/** Moves a file or folder to the desktop trash (Electron `shell.trashItem`). */
export type TrashFunction = (path: string) => Promise<void>;
