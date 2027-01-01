// assets.add: image bytes from base64 into the talk's assets/, on a real Session over a temp
// copy of the ISSTA fixture.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addAsset, assetSlug } from '../src/build/assets.ts';
import { applyComputed } from '../src/edit.ts';
import { ErrorCode, RpcError, type BuiltParams, type ChangedParams } from '../src/protocol.ts';
import { Session } from '../src/session.ts';
import { eventually, quiet, tempTalk } from './helpers.ts';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]).toString('base64');
const svg = (body: string, attrs = '') => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20"${attrs}>${body}</svg>`).toString('base64');
const sha8 = (b64: string) => createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex').slice(0, 8);

async function refusal(p: Promise<unknown>): Promise<RpcError> {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(RpcError);
  return e as RpcError;
}

describe('assets.add', () => {
  const t = tempTalk();
  const changed: ChangedParams[] = [];
  const built: BuiltParams[] = [];
  let session: Session;

  beforeAll(async () => {
    session = new Session({ changed: (p) => changed.push(p), built: (p) => built.push(p) }, undefined, () => {}, 60);
    await session.open({ path: t.root, watch: true });
    await quiet([changed, built]);
  });
  afterAll(async () => { await session.close(); t.cleanup(); });

  it('writes the decoded bytes once, as the app, and dedupes a repeat', async () => {
    changed.length = 0;
    const r = await addAsset(session, { name: 'Sage Logo.png', data: PNG });
    expect(r).toEqual({ path: `assets/sage-logo-${sha8(PNG)}.png`, width: 1, height: 1, existed: false });
    expect(fs.readFileSync(path.join(t.root, r.path))).toEqual(Buffer.from(PNG, 'base64'));
    await eventually(() => changed.some((c) => c.paths.includes(r.path)), 8_000, 'talk.changed');
    await quiet([changed, built]);
    expect(changed.every((c) => c.source === 'app')).toBe(true);
    expect(await addAsset(session, { name: 'Sage Logo.png', data: PNG })).toEqual({ ...r, existed: true });
  });

  it('refuses a path field, a name with a slash and oversize data', async () => {
    const withPath = { name: 'x.png', data: PNG, path: '/etc/passwd' };
    expect((await refusal(addAsset(session, withPath as never))).code).toBe(ErrorCode.InvalidParams);
    expect((await refusal(addAsset(session, { name: '../x.png', data: PNG }))).code).toBe(ErrorCode.InvalidParams);
    const big = 'A'.repeat(Math.ceil((21 * 1024 * 1024) / 3) * 4);
    expect((await refusal(addAsset(session, { name: 'big.png', data: big }))).code).toBe(ErrorCode.InvalidParams);
  });

  it('never overwrites a same-named file holding other bytes', async () => {
    const taken = path.join(t.root, `assets/seed-${sha8(PNG)}.png`);
    fs.writeFileSync(taken, 'edited in place');
    const r = await addAsset(session, { name: 'seed.png', data: PNG });
    expect(r).toMatchObject({ path: `assets/seed-${sha8(PNG)}-2.png`, existed: false });
    expect(fs.readFileSync(taken, 'utf8')).toBe('edited in place');
    expect(await addAsset(session, { name: 'seed.png', data: PNG })).toEqual({ ...r, existed: true });
  });

  it('slugs a dotted name into assets/', async () => {
    const r = await addAsset(session, { name: '..odd..png', data: PNG });
    expect(r.path).toMatch(/^assets\/[a-z0-9-]+-[0-9a-f]{8}\.png$/);
  });

  it('refuses before anything else on a talk that is not beat format', async () => {
    const host = { root: t.root, kind: 'legacy' as const, computedEdit: () => { throw new Error('no write'); } };
    const e = await refusal(addAsset(host as never, { name: 'x.png', data: JPEG }));
    expect(e.code).toBe(ErrorCode.UnsupportedForKind);
  });

  it('refuses bytes that are not the type the name says', async () => {
    const e = await refusal(addAsset(session, { name: 'photo.png', data: JPEG }));
    expect([e.code, e.data]).toEqual([ErrorCode.EditFailed, { code: 'unsupported-image' }]);
    expect((await refusal(addAsset(session, { name: 'notes.txt', data: PNG }))).data).toEqual({ code: 'unsupported-image' });
  });

  it('accepts a plain SVG and refuses scripted ones', async () => {
    expect(await addAsset(session, { name: 'box.svg', data: svg('<rect width="10" height="20"/>') })).toMatchObject({ width: 10, height: 20 });
    for (const bad of [svg('<script>alert(1)</script>'), svg('', ' onload="alert(1)"'), svg('<foreignObject><div>x</div></foreignObject>')]) {
      const e = await refusal(addAsset(session, { name: 'bad.svg', data: bad }));
      expect([e.code, e.data]).toEqual([ErrorCode.EditFailed, { code: 'unsafe-svg' }]);
    }
  });

  it('refuses a symlinked or non-folder assets/, or a symlinked target', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-outside-'));
    const dir = path.join(t.root, 'assets');
    const moved = path.join(t.root, 'assets-real');
    fs.renameSync(dir, moved);
    fs.symlinkSync(outside, dir);
    try {
      const e = await refusal(addAsset(session, { name: 'x.png', data: PNG }));
      expect(e.data).toEqual({ code: 'unsafe-asset-dir' });
      expect(fs.readdirSync(outside)).toEqual([]);
    } finally {
      fs.rmSync(dir);
      fs.renameSync(moved, dir);
    }
    fs.renameSync(dir, moved);
    fs.writeFileSync(dir, '');
    try {
      expect((await refusal(addAsset(session, { name: 'x.png', data: PNG }))).data).toEqual({ code: 'unsafe-asset-dir' });
    } finally {
      fs.rmSync(dir);
      fs.renameSync(moved, dir);
    }
    const target = path.join(dir, `evil-${sha8(PNG)}.png`);
    fs.symlinkSync(path.join(outside, 'evil.png'), target);
    const e = await refusal(addAsset(session, { name: 'evil.png', data: PNG }));
    expect(e.data).toEqual({ code: 'unsafe-asset-dir' });
    expect(fs.readdirSync(outside)).toEqual([]);
    fs.rmSync(target);
    fs.rmSync(outside, { recursive: true });
  });
});

describe('assetSlug', () => {
  it('keeps [a-z0-9-] and at most 40 chars of the name', () => {
    expect(assetSlug('../../etc/Sage Logo.png')).toBe('etc-sage-logo');
    expect(assetSlug(`${'Ab'.repeat(30)}.png`)).toBe('ab'.repeat(20));
    expect(assetSlug('..png')).toBe('image');
  });
});

describe('applyComputed with binaries only', () => {
  it('writes the binary and nothing else', () => {
    const t = tempTalk();
    const list = () => fs.readdirSync(t.root, { recursive: true, encoding: 'utf8' }).filter((f) => !f.startsWith('.sage')).sort();
    const before = list();
    const content = Buffer.from(PNG, 'base64');
    const a = applyComputed(t.root, null, [], () => [], [{ rel: 'assets/new.png', content }]);
    expect(a).toEqual({ changed: ['assets/new.png'], inverse: { patches: [], digests: {} } });
    expect(list()).toEqual([...before, 'assets/new.png'].sort());
    expect(fs.readFileSync(path.join(t.root, 'assets/new.png'))).toEqual(content);
    t.cleanup();
  });
});
