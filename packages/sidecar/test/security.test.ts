// docs/security.md: one negative case per checklist line, each through the real sidecar's RPC
// (node --import tsx src/main.ts) on a temp copy of fixtures/issta26.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ErrorCode, MAX_BATCH_OPS, PresetErrorCode } from '../src/protocol.ts';
import { REPO_ROOT, RPC_FIXTURES, tempTalk } from './helpers.ts';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MB = 1024 * 1024;
type Reply = { result?: Record<string, unknown>; error?: { code: number; message: string; data?: { code?: string } } };

const svg = (body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${body}</svg>`).toString('base64');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const flyIn = () => (JSON.parse(fs.readFileSync(path.join(RPC_FIXTURES, 'presets/presets.get.response.json'), 'utf8')) as { result: { doc: Record<string, unknown> } }).result.doc;
const withTranslate = (expr: string) => ({ ...flyIn(), id: 'evil', calls: [{ fn: 'anim', at: 0, dur: 'dur', kf: [{ translate: `{${expr}}px 0px` }, { translate: '0px 0px' }] }] });
const nested = (depth: number): unknown => (depth <= 1 ? 0 : { x: nested(depth - 1) });

describe('security: the build surface over RPC', () => {
  const talk = tempTalk();
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-sec-lib-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-sec-out-'));
  const pending = new Map<number, (r: Reply) => void>();
  let proc: ChildProcessWithoutNullStreams;
  let nextId = 1;

  const call = (method: string, params?: unknown): Promise<Reply> => {
    const id = nextId++;
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })}\n`);
    return new Promise((resolve) => pending.set(id, resolve));
  };
  const refused = async (method: string, params: unknown, code: number, dataCode?: string) => {
    const r = await call(method, params);
    expect(r.error?.code, r.error?.message ?? 'expected a refusal').toBe(code);
    if (dataCode) expect(r.error?.data?.code).toBe(dataCode);
    return r.error!;
  };

  beforeAll(async () => {
    proc = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], { cwd: PKG, env: { ...process.env, SAGE_PRESET_LIBRARY: lib, SAGE_LOG: 'warn' } });
    let buf = '';
    proc.stdout.on('data', (c: Buffer) => {
      buf += c.toString('utf8');
      for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
        const msg = JSON.parse(buf.slice(0, nl)) as Reply & { id?: number };
        buf = buf.slice(nl + 1);
        if (typeof msg.id === 'number') pending.get(msg.id)?.(msg);
      }
    });
    proc.stderr.on('data', () => {});
    expect((await call('talk.open', { path: talk.root, watch: false })).error).toBeUndefined();
  });
  afterAll(async () => {
    proc.stdin.end();
    await new Promise((r) => proc.on('exit', r));
    talk.cleanup();
    for (const d of [lib, outside]) fs.rmSync(d, { recursive: true, force: true });
  });

  describe('assets.add', () => {
    it('reads no path from the request', () => refused('assets.add', { name: 'x.png', data: PNG, path: '/etc/passwd' }, ErrorCode.InvalidParams));
    it('refuses a name that is a path', () => refused('assets.add', { name: '../../x.png', data: PNG }, ErrorCode.InvalidParams));
    it('slugs the name into assets/', async () => {
      const r = await call('assets.add', { name: 'Evil <img onerror=x>.png', data: PNG });
      expect(r.result?.path).toMatch(/^assets\/evil-img-onerror-x-[0-9a-f]{8}\.png$/);
    });
    it('refuses a scripted SVG', () => refused('assets.add', { name: 'x.svg', data: svg('<script>alert(1)</script>') }, ErrorCode.EditFailed, 'unsafe-svg'));
    it('refuses data over 20 MB', () => refused('assets.add', { name: 'big.png', data: 'A'.repeat(Math.ceil((21 * MB) / 3) * 4) }, ErrorCode.InvalidParams));
    it('refuses to write through a symlinked assets/', async () => {
      const assets = path.join(talk.root, 'assets');
      fs.renameSync(assets, `${assets}.real`);
      fs.symlinkSync(outside, assets);
      try {
        await refused('assets.add', { name: 'y.svg', data: svg('<rect width="1" height="1"/>') }, ErrorCode.EditFailed, 'unsafe-asset-dir');
        expect(fs.readdirSync(outside)).toEqual([]);
      } finally {
        fs.unlinkSync(assets);
        fs.renameSync(`${assets}.real`, assets);
      }
    });
  });

  it('publish warns when it inlines an asset over 5 MB', async () => {
    fs.appendFileSync(path.join(talk.root, 'assets/sage.png'), Buffer.alloc(6 * MB));
    const r = await call('talk.publish', { slug: 'sec' });
    expect((r.result?.warnings as { code: string }[]).map((w) => w.code)).toContain('publish-asset-large');
  });

  it('insertElement refuses an image src outside the talk (pasteElement is not on the wire yet)', () =>
    refused('talk.edit', { op: 'insertElement', args: { kind: 'image', root: 'c4', id: 'c4-evil', box: { x: 0, y: 0, w: 10, h: 10 }, src: 'javascript:alert(1)' } }, ErrorCode.EditFailed, 'unsafe-attr'));

  describe('setAttr', () => {
    it.each([['onclick', 'x()'], ['ONLOAD', 'x()'], ['srcdoc', '<script>x()</script>'], ['href', ' JaVaScript:alert(1)'], ['src', 'data:text/html,<script>x()</script>']])(
      'refuses %s', async (name, value) => { await refused('talk.edit', { op: 'setAttr', args: { id: 'c1-eye', name, value } }, ErrorCode.EditFailed, 'unsafe-attr'); });
  });

  describe('presets.import', () => {
    it('refuses text over 64 KB', () => refused('presets.import', { text: ' '.repeat(64 * 1024 + 1) }, ErrorCode.InvalidParams));
    it('refuses nesting past the depth cap', async () => {
      const e = await refused('presets.import', { text: JSON.stringify({ ...flyIn(), id: 'deep', extra: nested(40) }) }, PresetErrorCode.PresetInvalid);
      expect(e.message).toContain('nested deeper than 16');
    });
    // Import stores the text; the no-eval evaluator refuses these when the preset is expanded.
    it.each(['constructor', 'process.env', 'distance.__proto__', 'alert(1)'])('expands no calls for %s', async (expr) => {
      const saved = await call('presets.import', { text: JSON.stringify(withTranslate(expr)) });
      const r = await call('presets.expand', { id: saved.result?.id, scope: 'library' });
      expect(r.result).toMatchObject({ calls: null, problems: [expect.any(String)] });
    });
  });

  describe('batch', () => {
    const step = { op: 'setText', args: { id: 'c1-eye', html: 'x' } };
    it(`refuses more than ${MAX_BATCH_OPS} steps`, () =>
      refused('talk.edit', { op: 'batch', args: { title: 'Big', ops: Array(MAX_BATCH_OPS + 1).fill(step) } }, ErrorCode.InvalidParams));
    it(`applies ${MAX_BATCH_OPS} steps as one undo step`, async () => {
      const r = await call('talk.edit', { op: 'batch', args: { title: 'Many', ops: Array(MAX_BATCH_OPS).fill(step) } });
      expect(r.error).toBeUndefined();
      expect(r.result?.changed).toHaveLength(1);
    }, 30_000);
  });

  it('docs/security.md has a section for every area this suite pins', () => {
    const doc = fs.readFileSync(path.join(REPO_ROOT, 'docs/security.md'), 'utf8');
    for (const area of ['assets.add', 'pasteElement and duplicate', 'setAttr', 'Preset import', 'Batch cost', 'Compose made', 'Canvas page messages']) {
      expect(doc).toContain(`## ${area}`);
    }
  });

  it("talk.compose refuses made 'claude' from an RPC caller", () =>
    refused('talk.compose', { intent: 'insert', kind: 'text', beat: 'tools.d4c', text: 'Hi', made: 'claude' }, ErrorCode.InvalidParams));
});
