// Command handlers by type: each feature registers its own, the IPC dispatches through here.
import type { Command, CommandOf, CommandType } from '../shared/commands.ts';

type Handler<T extends CommandType> = (cmd: CommandOf<T>) => Promise<void> | void;

export class CommandRegistry {
  private readonly handlers = new Map<CommandType, (cmd: Command) => Promise<void> | void>();

  on<T extends CommandType>(type: T, handler: Handler<T>): this {
    if (this.handlers.has(type)) throw new Error(`two handlers for ${type}`);
    this.handlers.set(type, handler as (cmd: Command) => Promise<void> | void);
    return this;
  }

  has(type: CommandType): boolean { return this.handlers.has(type); }

  async dispatch(cmd: Command): Promise<void> {
    const h = this.handlers.get(cmd.type);
    if (!h) throw new Error(`${cmd.type} is not available`);
    await h(cmd);
  }
}
