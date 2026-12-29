// IPC channel names. No imports: the sandboxed preloads load this file, and they can require nothing.

export const IPC = {
  /** renderer -> main (invoke): run a Command. */
  command: 'sage:command',
  /** renderer -> main (invoke): the current AppState. */
  getState: 'sage:get-state',
  /** main -> renderer: a new AppState. */
  state: 'sage:state',
} as const;
