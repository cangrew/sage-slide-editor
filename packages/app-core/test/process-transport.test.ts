// ProcessTransport against a real child: a tiny Node echo sidecar.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProcessTransport, developmentConfiguration, type SidecarConfiguration } from '../src/process-transport.ts';
import { SidecarClient, SidecarError, type TransportEvent } from '../src/sidecar-client.ts';
import { until } from './support/fake-transport.ts';
import { tempDir, write } from './support/temp.ts';

const ECHO = `
process.stderr.write('echo up\\n');
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.method === 'hang') { process.stdin.removeAllListeners('end'); setInterval(() => {}, 1e6); process.on('SIGTERM', () => {}); continue; }
    if (m.id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { echo: m.method } }) + '\\n');
  }
});
process.stdin.on('end', () => process.exit(0));
`;

function echoConfig(extra: Partial<SidecarConfiguration> = {}): SidecarConfiguration {
  const script = write(join(tempDir(), 'echo.mjs'), ECHO);
  return { executable: process.execPath, args: [script], requestTimeoutMs: 5000, mode: 'custom', ...extra };
}

describe('ProcessTransport', () => {
  it('talks NDJSON to a child and reports its exit', async () => {
    const stderr: string[] = [];
    const client = new SidecarClient({ transport: () => new ProcessTransport(echoConfig({ stderr: (s) => stderr.push(s) })) });
    client.start();
    expect(await client.request('a.b')).toStrictEqual({ echo: 'a.b' });
    await client.stop(2000);
    expect(await client.waitForTermination(100)).toStrictEqual({ reason: 'exit', status: 0, expected: true });
    await until(() => stderr.join('').includes('echo up'));
  });

  it('reports a kill as a signal', async () => {
    const t = new ProcessTransport(echoConfig({ env: { ...process.env } as Record<string, string>, cwd: tempDir() }));
    const events: TransportEvent[] = [];
    t.start((e) => events.push(e));
    expect(t.pid).toBeGreaterThan(0);
    t.terminate(true);
    await until(() => events.some((e) => e.type === 'closed'));
    expect(events.at(-1)).toStrictEqual({ type: 'closed', termination: { reason: 'uncaughtSignal', status: 9, expected: false } });
    t.terminate(false); // no-op once gone
    expect(() => t.send('x\n')).toThrow(SidecarError);
  });

  it('stop escalates to SIGTERM and SIGKILL for a sidecar that ignores stdin', async () => {
    const client = new SidecarClient({ transport: () => new ProcessTransport(echoConfig()) });
    client.start();
    client.notify('hang');
    await new Promise((r) => setTimeout(r, 100));
    await client.stop(150);
    const term = await client.waitForTermination(100);
    expect(term?.expected).toBe(true);
    expect(term?.reason).toBe('uncaughtSignal');
  });

  it('fails to launch a missing executable', () => {
    const t = new ProcessTransport({ executable: '/nope/node', args: [], requestTimeoutMs: 1, mode: 'custom' });
    expect(() => t.start(() => {})).toThrow(/could not be started: \/nope\/node/);
  });

  it('builds the development configuration', () => {
    const c = developmentConfiguration('/repo', '/usr/bin/node');
    expect(c).toMatchObject({ executable: '/usr/bin/node', args: ['--import', 'tsx', 'src/main.ts'], cwd: '/repo/packages/sidecar', mode: 'development' });
  });
});
