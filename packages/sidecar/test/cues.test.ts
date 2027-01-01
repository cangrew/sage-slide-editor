// talk.cues through Session on a temp copy of fixtures/issta26 (the real core), and through the
// real sidecar process for the dispatcher: rows and digests pass the protocol checkers, ref and
// target filter, and a legacy deck is refused.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256 } from '../src/edit.ts';
import { ErrorCode, RpcError, motionResultCheckers } from '../src/protocol.ts';
import { sageCore } from '../src/sage-core.ts';
import { Session } from '../src/session.ts';
import { tempTalk } from './helpers.ts';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const noEvents = { changed: () => {}, built: () => {} };

describe('Session.cues on issta26', () => {
  let t: ReturnType<typeof tempTalk>;
  let s: Session;
  beforeAll(async () => {
    t = tempTalk();
    s = new Session(noEvents, sageCore, () => {}, 60);
    await s.open({ path: t.root, watch: false });
  }, 60_000);
  afterAll(async () => { await s.close(); t.cleanup(); });

  it('returns rows and digests that pass the checkers', async () => {
    const r = await s.cues(undefined);
    expect(motionResultCheckers['talk.cues'](r)).toEqual([]);
    expect(r.cues.length).toBeGreaterThan(0);
    expect(r.digests['beats/tools.js']).toBe(sha256(fs.readFileSync(path.join(t.root, 'beats/tools.js'), 'utf8')));
  });

  it('keeps one beat with ref', async () => {
    const r = await s.cues({ ref: 'tools.rr' });
    expect(motionResultCheckers['talk.cues'](r)).toEqual([]);
    expect(r.cues.length).toBeGreaterThan(0);
    expect(r.cues.every((c) => c.beat === 'tools.rr')).toBe(true);
    expect(r.cues.some((c) => c.origin === 'js' && c.method === 'in' && c.sel === '#c5-eye')).toBe(true);
  });

  it('keeps the rows that animate an element with target', async () => {
    const r = await s.cues({ target: '#c5-eye' });
    expect(r.cues.length).toBeGreaterThan(0);
    expect(r.cues.every((c) => c.targets.includes('#c5-eye'))).toBe(true);
    expect((await s.cues({ ref: 'tools.rr', target: '#no-such-element' })).cues).toEqual([]);
  });
});

describe('Session.cues on a legacy deck', () => {
  it('throws UnsupportedForKind', async () => {
    const legacy = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-legacy-'));
    fs.writeFileSync(path.join(legacy, 'index.html'), '<!doctype html>');
    fs.writeFileSync(path.join(legacy, 'talk.js'), '');
    const s = new Session(noEvents, sageCore, () => {});
    try {
      await s.open({ path: legacy, watch: false });
      const e = await s.cues({ ref: 'tools.rr' }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(RpcError);
      expect((e as RpcError).code).toBe(ErrorCode.UnsupportedForKind);
    } finally { await s.close(); fs.rmSync(legacy, { recursive: true, force: true }); }
  });
});

describe('Session.cues motion paths', () => {
  /** A temp issta26 whose tools chapter names `motion`, with tools.js copied there. */
  async function withMotion(motion: string, place: (root: string) => string) {
    const t = tempTalk();
    const spinePath = path.join(t.root, 'talk.json');
    const spine = JSON.parse(fs.readFileSync(spinePath, 'utf8')) as { chapters: { id: string; motion?: string }[] };
    const chapters = spine.chapters.map((c) => (c.id === 'tools' ? { ...c, motion } : c));
    fs.writeFileSync(spinePath, JSON.stringify({ ...spine, chapters }, null, 2));
    fs.copyFileSync(path.join(t.root, 'beats/tools.js'), place(t.root));
    const s = new Session(noEvents, sageCore, () => {});
    await s.open({ path: t.root, watch: false });
    return { t, s };
  }

  it('leaves out a motion file outside the talk', async () => {
    const { t, s } = await withMotion('../outside.js', (root) => path.join(root, '../outside.js'));
    try {
      const r = await s.cues(undefined);
      expect(motionResultCheckers['talk.cues'](r)).toEqual([]);
      expect(r.cues.length).toBeGreaterThan(0);
      expect(JSON.stringify(r)).not.toContain('outside.js');
      expect(Object.keys(r.digests)).not.toContain('../outside.js');
      expect((await s.cues({ ref: 'tools.rr' })).cues).toEqual([]);
    } finally { await s.close(); t.cleanup(); }
  }, 60_000);

  it('leaves out a motion path the edit path would not accept as written', async () => {
    const { t, s } = await withMotion('./beats/tools2.js', (root) => path.join(root, 'beats/tools2.js'));
    try {
      const r = await s.cues(undefined);
      expect(motionResultCheckers['talk.cues'](r)).toEqual([]);
      expect(Object.keys(r.digests).some((f) => f.includes('tools2'))).toBe(false);
    } finally { await s.close(); t.cleanup(); }
  }, 60_000);
});

describe('talk.cues through the sidecar', () => {
  it('dispatches and checks params', async () => {
    const t = tempTalk();
    const proc = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], { cwd: PKG, env: process.env });
    const replies = new Map<number, { result?: unknown; error?: { code: number } }>();
    let buf = '';
    proc.stdout.on('data', (c: Buffer) => {
      buf += c.toString('utf8');
      for (let nl; (nl = buf.indexOf('\n')) >= 0; buf = buf.slice(nl + 1)) {
        const line = buf.slice(0, nl);
        if (!line.startsWith('{')) continue;
        try {
          const m = JSON.parse(line) as { id?: number; result?: unknown; error?: { code: number } };
          if (typeof m.id === 'number') replies.set(m.id, m);
        } catch { /* not a reply; stderr is reported on exit */ }
      }
    });
    let stderr = '';
    let exited: string | null = null;
    proc.stderr.on('data', (c: Buffer) => { stderr += c.toString('utf8'); });
    proc.on('exit', (code, signal) => { exited = `sidecar exited (${code ?? signal})`; });
    const send = async (id: number, method: string, params?: unknown) => {
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      const end = Date.now() + 30_000;
      while (!replies.has(id)) {
        if (exited || Date.now() > end) throw new Error(`${exited ?? `no reply to ${method}`}\n${stderr}`);
        await new Promise((r) => setTimeout(r, 25));
      }
      return replies.get(id)!;
    };
    try {
      await send(1, 'talk.open', { path: t.root, watch: false });
      expect((await send(2, 'talk.cues', { ref: 7 })).error?.code).toBe(ErrorCode.InvalidParams);
      const ok = await send(3, 'talk.cues', { ref: 'tools.rr' });
      expect(motionResultCheckers['talk.cues'](ok.result)).toEqual([]);
    } finally { proc.kill(); t.cleanup(); }
  }, 60_000);
});
