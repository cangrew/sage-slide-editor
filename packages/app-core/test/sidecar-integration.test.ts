// Integration with the real sidecar (SidecarIntegrationTests in SidecarClientTests.swift).
// Runs when node and packages/sidecar/node_modules/tsx are present.
import { cpSync, existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ProcessTransport, developmentConfiguration } from '../src/process-transport.ts';
import { SidecarClient, type SidecarEvent } from '../src/sidecar-client.ts';
import { findNode } from '../src/sidecar-locator.ts';
import { repoRoot } from './support/fixtures.ts';
import { tempDir, until } from './support/index.ts';

const node = findNode() ?? process.execPath;
const available = existsSync(join(repoRoot, 'packages/sidecar/node_modules/tsx')) && existsSync(join(repoRoot, 'fixtures/issta26'));

function beatCount(talk: string): number {
  const spine = JSON.parse(readFileSync(join(talk, 'talk.json'), 'utf8')) as { chapters: { beats?: unknown[] }[] };
  return spine.chapters.reduce((n, c) => n + (c.beats?.length ?? 0), 0);
}

describe.skipIf(!available)('the real sidecar', () => {
  it('opens and lays out the ISSTA fixture, survives a crash, and stops', async () => {
    const talk = join(tempDir('sage-ts-'), 'issta26');
    cpSync(join(repoRoot, 'fixtures/issta26'), talk, { recursive: true });
    let stderr = '';
    const config = { ...developmentConfiguration(repoRoot, node), stderr: (s: string) => { stderr += s; } };
    const client = new SidecarClient({ transport: () => new ProcessTransport(config), requestTimeoutMs: 30_000 });
    const log: SidecarEvent[] = [];
    client.subscribe((e) => log.push(e));
    client.start();

    const ping = await client.ping();
    expect(ping.pong && ping.protocol === 1).toBe(true);

    const open = await client.open(talk);
    expect(open.kind).toBe('beatFormat');
    expect(open.build?.ok).toBe(true);
    expect(open.holds?.length).toBe(beatCount(talk));
    const film = fileURLToPath(open.filmURL);
    expect(basename(film)).toBe('index.html');
    expect(existsSync(film)).toBe(true);

    const layout = await client.layout();
    expect(layout.holds.slice(0, 4).map((h) => h.at)).toStrictEqual([5, 13.5, 20.5, 27.5]);
    expect(layout.holds).toStrictEqual(open.holds);
    await until(() => log.some((e) => e.type === 'notification' && e.method === 'talk.built'));

    await expect(client.request('talk.nope')).rejects.toMatchObject({ detail: { kind: 'remote', error: { code: -32601, message: 'no such method: talk.nope' } } });

    // Crash and restart: the client sees the termination and re-opens the talk.
    client.kill();
    await until(() => log.some((e) => e.type === 'terminated'));
    expect(log.find((e) => e.type === 'terminated')).toStrictEqual({ type: 'terminated', termination: { reason: 'uncaughtSignal', status: 9, expected: false } });
    const reopened = await client.restart();
    expect(reopened?.holds).toStrictEqual(open.holds);

    await client.stop();
    expect(await client.waitForTermination(5000)).toStrictEqual({ reason: 'exit', status: 0, expected: true });
    expect(stderr).toContain('shutting down: app.shutdown');
  }, 120_000);
});
