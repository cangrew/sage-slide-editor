// Runs one command from the renderer: validated first, failures turned into a message.
import { commandSchema, type Command, type CommandResult } from '../shared/commands.ts';

export type CommandHandler = (cmd: Command) => Promise<void> | void;

export async function runCommand(raw: unknown, handle: CommandHandler, log: (t: string) => void): Promise<CommandResult> {
  const parsed = commandSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: 'The app sent a command it does not know.' };
  try {
    await handle(parsed.data);
    return { ok: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    log(`command ${parsed.data.type} failed: ${message}\n`);
    return { ok: false, message };
  }
}
