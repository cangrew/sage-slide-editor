import { describe, expect, it } from 'vitest';
import { runCommand } from '../src/main/command-runner.ts';
import type { Command } from '../src/shared/commands.ts';

describe('runCommand', () => {
  it('runs a valid command', async () => {
    const got: Command[] = [];
    expect(await runCommand({ type: 'talk.open', path: '/x' }, (c) => { got.push(c); }, () => {})).toEqual({ ok: true });
    expect(got).toEqual([{ type: 'talk.open', path: '/x' }]);
  });

  it.each([
    [{ type: 'nope' }], [{ type: 'talk.open' }], [{ type: 'talk.open', path: '' }], [null], ['talk.close'], [{ type: 'talk.open', path: 'x'.repeat(5000) }],
  ])('refuses %j without calling the handler', async (raw) => {
    let called = false;
    expect(await runCommand(raw, () => { called = true; }, () => {})).toEqual({ ok: false, message: 'The app sent a command it does not know.' });
    expect(called).toBe(false);
  });

  it('turns a failure into a message and logs it', async () => {
    const logs: string[] = [];
    const r = await runCommand({ type: 'talk.close' }, () => { throw new Error('boom'); }, (t) => logs.push(t));
    expect(r).toEqual({ ok: false, message: 'boom' });
    expect(logs).toEqual(['command talk.close failed: boom\n']);
  });
});
