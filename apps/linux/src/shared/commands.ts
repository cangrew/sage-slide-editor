// Commands the renderer sends to the main process. The main process validates every command at
// the IPC boundary with these schemas before acting on it: the renderer is never trusted.
import { z } from 'zod';

const path = z.string().min(1).max(4096);

export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('talk.openDialog') }),
  z.object({ type: z.literal('talk.newDialog') }),
  z.object({ type: z.literal('talk.open'), path }),
  z.object({ type: z.literal('talk.close') }),
  z.object({ type: z.literal('talk.reveal') }),
  z.object({ type: z.literal('talk.convertToPackage') }),
  z.object({ type: z.literal('talk.dismissPackageOffer') }),
  z.object({ type: z.literal('status.clearError') }),
]);

export type Command = z.infer<typeof commandSchema>;
export type CommandType = Command['type'];

/** What a command returns to the renderer: a failure carries a message for the UI. */
export type CommandResult = { ok: true } | { ok: false; message: string };

export const IPC = {
  /** renderer -> main (invoke): run a Command. */
  command: 'sage:command',
  /** renderer -> main (invoke): the current AppState. */
  getState: 'sage:get-state',
  /** main -> renderer: a new AppState. */
  state: 'sage:state',
} as const;
