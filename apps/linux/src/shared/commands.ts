// Commands the renderer sends to the main process: every feature lists its own in
// shared/commands/<feature>.ts. The main process validates each command with these schemas at
// the IPC boundary before acting on it: the renderer is never trusted.
import { z } from 'zod';
import { canvasCommands } from './commands/canvas.ts';
import { talkCommands } from './commands/talk.ts';
import { thumbsCommands } from './commands/thumbs.ts';
import { claudeCommands } from './commands/claude.ts';
import { themesCommands } from './commands/themes.ts';
import { publishCommands } from './commands/publish.ts';
import { presentCommands } from './commands/present.ts';
import { buildCommands } from './commands/build.ts';
import { animationsCommands } from './commands/animations.ts';
import { layoutCommands } from './commands/layout.ts';
import { diagramCommands } from './commands/diagram.ts';


export const commandSchema = z.discriminatedUnion('type', [
  ...talkCommands,
  ...canvasCommands,
  ...thumbsCommands,
  ...claudeCommands,
  ...themesCommands,
  ...publishCommands,
  ...presentCommands,
  ...buildCommands,
  ...animationsCommands,
  ...layoutCommands,
  ...diagramCommands,
]);

export type Command = z.infer<typeof commandSchema>;
export type CommandType = Command['type'];
export type CommandOf<T extends CommandType> = Extract<Command, { type: T }>;

/** What a command returns to the renderer: a failure carries a message for the UI. */
export type CommandResult = { ok: true } | { ok: false; message: string };

export { IPC } from './ipc-channels.ts';
