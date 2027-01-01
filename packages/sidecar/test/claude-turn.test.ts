// ClaudeTurnRecorder: pre-images of the files Claude writes during one turn, with exclusions.
import fs from 'node:fs';
import path from 'node:path';
import { applyPatches } from '@sage/core';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ClaudeTurnRecorder, FILE_CAP, LOG_BYTES, LOG_STEPS, LOG_TOTAL, TURN_CAP, logTurn, textDigest, type TurnRecord, type WriteLog,
} from '../src/claude/turn.ts';
import { Session } from '../src/session.ts';
import { eventually, tempTalk } from './helpers.ts';
import type { ChangedParams } from '../src/protocol.ts';

let disk: Map<string, Buffer>, rec: ClaudeTurnRecorder;
const read = (rel: string): Buffer | null => disk.get(rel) ?? null;
const put = (rel: string, text: string | Buffer): void => {
  disk.set(rel, typeof text === 'string' ? Buffer.from(text) : text);
};

beforeEach(() => {
  disk = new Map();
  rec = new ClaudeTurnRecorder(read);
  rec.begin('t1');
});

describe('ClaudeTurnRecorder', () => {
  it('keeps the first capture of a file', () => {
    put('beats/a.js', 'one');
    rec.before('beats/a.js');
    put('beats/a.js', 'two');
    rec.before('beats/a.js');
    put('beats/a.js', 'three');
    expect(rec.finish(read)).toEqual({
      turn: 't1',
      files: [{ rel: 'beats/a.js', before: 'one', after: 'three' }],
      excluded: [],
    });
  });

  it('marks a file mixed when the app or an external writer also touches it', () => {
    put('a.html', 'a'); put('b.html', 'b');
    rec.before('a.html'); rec.before('b.html');
    rec.noteOther('a.html', 'app');
    rec.noteOther('b.html', 'external');
    const out = rec.finish(read);
    expect(out.files).toEqual([]);
    expect(out.excluded).toEqual([{ rel: 'a.html', reason: 'mixed' }, { rel: 'b.html', reason: 'mixed' }]);
  });

  it('marks a file mixed when the other write came before the capture', () => {
    put('c.html', 'c');
    rec.noteOther('c.html', 'external');
    rec.before('c.html');
    expect(rec.finish(read)).toEqual({ turn: 't1', files: [], excluded: [{ rel: 'c.html', reason: 'mixed' }] });
  });

  it('lists an external write to a file Claude did not announce, and ignores a lone app write', () => {
    rec.noteOther('x.js', 'external');
    rec.noteOther('y.js', 'app');
    expect(rec.finish(read).excluded).toEqual([{ rel: 'x.js', reason: 'external' }]);
  });

  it('reports a clean before digest only for a file Claude alone wrote from existing text', () => {
    put('a.js', 'a0');
    put('b.js', 'b0');
    rec.before('a.js');
    rec.before('b.js');
    rec.before('new.js');
    rec.noteOther('b.js', 'app');
    expect([rec.cleanBefore('a.js'), rec.cleanBefore('b.js'), rec.cleanBefore('new.js'), rec.cleanBefore('c.js')]).toEqual([textDigest('a0'), null, null, null]);
  });

  it('gives a created file a null before and lists it as created', () => {
    rec.before('scenes/new.html');
    put('scenes/new.html', '<p>new</p>');
    const out = rec.finish(read);
    expect(out.files).toEqual([{ rel: 'scenes/new.html', before: null, after: '<p>new</p>' }]);
    expect(out.excluded).toEqual([{ rel: 'scenes/new.html', reason: 'created' }]);
  });

  it('drops a file announced but never written, since nothing changed', () => {
    rec.before('ghost.html');
    expect(rec.finish(read)).toEqual({ turn: 't1', files: [], excluded: [] });
  });

  it('excludes a file the reader reports as over the cap without reading it', () => {
    const sized = (rel: string): Buffer | null | 'tooLarge' => (rel === 'huge.bin' ? 'tooLarge' : read(rel));
    const r = new ClaudeTurnRecorder(sized);
    r.begin('t1');
    put('grow.txt', 'small');
    r.before('huge.bin'); r.before('grow.txt');
    const after = (rel: string): Buffer | null | 'tooLarge' => (rel === 'grow.txt' ? 'tooLarge' : read(rel));
    expect(r.finish(after).excluded).toEqual([
      { rel: 'huge.bin', reason: 'tooLarge' },
      { rel: 'grow.txt', reason: 'tooLarge' },
    ]);
  });

  it('records a read that throws as binary instead of throwing, and still resets', () => {
    const boom = (): Buffer => { throw new Error('EISDIR'); };
    const r = new ClaudeTurnRecorder(boom);
    r.begin('t1');
    r.before('dir');
    expect(r.finish(boom)).toEqual({ turn: 't1', files: [], excluded: [{ rel: 'dir', reason: 'binary' }] });
    put('late.txt', 'x');
    rec.before('late.txt');
    expect(rec.finish(boom).excluded).toEqual([{ rel: 'late.txt', reason: 'binary' }]);
    expect(rec.finish(read)).toEqual({ turn: null, files: [], excluded: [] });
  });

  it('keeps a leading UTF-8 BOM so before round-trips to the original bytes', () => {
    const original = Buffer.from([0xef, 0xbb, 0xbf, 0x61]);
    put('talk.md', original);
    rec.before('talk.md');
    put('talk.md', 'b');
    const [file] = rec.finish(read).files;
    expect(Buffer.from(file?.before ?? '')).toEqual(original);
  });

  it('excludes binary files and files over the per-file cap', () => {
    put('img.png', Buffer.from([0x89, 0x50, 0x00, 0x47]));
    put('big.txt', 'x'.repeat(FILE_CAP + 1));
    put('grow.txt', 'small');
    rec.before('img.png'); rec.before('big.txt'); rec.before('grow.txt');
    put('grow.txt', 'y'.repeat(FILE_CAP + 1));
    expect(rec.finish(read)).toEqual({
      turn: 't1',
      files: [],
      excluded: [
        { rel: 'img.png', reason: 'binary' },
        { rel: 'big.txt', reason: 'tooLarge' },
        { rel: 'grow.txt', reason: 'tooLarge' },
      ],
    });
  });

  it('excludes files once the turn passes its total cap', () => {
    const n = Math.floor(TURN_CAP / FILE_CAP) + 1;
    const rels = Array.from({ length: n }, (_, i) => `f${i}.txt`);
    for (const rel of rels) { put(rel, 'z'.repeat(FILE_CAP / 2)); rec.before(rel); }
    const out = rec.finish(read);
    const kept = out.files.length;
    expect(kept).toBeLessThan(n);
    expect(out.excluded.map((e) => e.reason)).toEqual(Array(n - kept).fill('tooLarge'));
    const total = out.files.reduce((s, f) => s + (f.before?.length ?? 0) + (f.after?.length ?? 0), 0);
    expect(total).toBeLessThanOrEqual(TURN_CAP);
  });

  it('resets on finish and ignores captures outside a turn', () => {
    put('a.js', 'a');
    rec.before('a.js');
    rec.finish(read);
    rec.before('a.js');
    rec.noteOther('b.js', 'external');
    expect(rec.finish(read)).toEqual({ turn: null, files: [], excluded: [] });
    rec.begin('t2');
    expect(rec.finish(read)).toEqual({ turn: 't2', files: [], excluded: [] });
  });
});

describe('Claude write log', () => {
  const turn = (rel: string, before: string | null, after: string | null): TurnRecord => ({ turn: '1', files: [{ rel, before, after }], excluded: [] });
  const run = (texts: string[], rel = 'a.js'): WriteLog => texts.slice(1).reduce((log, after, i) => logTurn(log, turn(rel, texts[i]!, after)), new Map() as WriteLog);

  it('chains two Claude writes by digest, each step a minimized patch', () => {
    const log = run(['abc', 'aXc', 'aXcY']);
    const steps = log.get('a.js')!;
    expect(steps.map((s) => [s.from, s.to])).toEqual([
      [textDigest('abc'), textDigest('aXc')],
      [textDigest('aXc'), textDigest('aXcY')],
    ]);
    expect(steps[0]!.patch).toEqual({ file: 'a.js', range: [1, 2], newText: 'X' });
    expect(applyPatches('aXc', [steps[1]!.patch])).toBe('aXcY');
  });

  it('skips unchanged, created and deleted files, and leaves the input log untouched', () => {
    const empty: WriteLog = new Map();
    const record: TurnRecord = { turn: '1', files: [
      { rel: 'same.js', before: 'x', after: 'x' }, { rel: 'new.js', before: null, after: 'n' }, { rel: 'gone.js', before: 'g', after: null },
    ], excluded: [] };
    expect(logTurn(empty, record).size).toBe(0);
    logTurn(empty, turn('a.js', 'a', 'b'));
    expect(empty.size).toBe(0);
  });

  it('drops a file\'s chain when Claude deletes it or the turn excludes it', () => {
    const log = run(['v0', 'v1']);
    expect(logTurn(log, turn('a.js', 'v1', null)).has('a.js')).toBe(false);
    const mixed: TurnRecord = { turn: '2', files: [], excluded: [{ rel: 'a.js', reason: 'mixed' }] };
    expect(logTurn(log, mixed).has('a.js')).toBe(false);
  });

  it('never splits a surrogate pair in a logged patch', () => {
    const [step] = run(['x\u{1F600}y', 'x\u{1F601}y']).get('a.js')!;
    expect(step!.patch).toEqual({ file: 'a.js', range: [1, 3], newText: '\u{1F601}' });
  });

  it('keeps at most LOG_TOTAL of patch text across files, dropping the least recently written', () => {
    const chunk = Math.floor(FILE_CAP / 2);
    const files = Array.from({ length: (2 * LOG_TOTAL) / chunk }, (_, i) => `f${i}.js`);
    const log = files.reduce((l, rel) => logTurn(l, turn(rel, '', 'z'.repeat(chunk))), new Map() as WriteLog);
    const bytes = [...log.values()].flat().reduce((n, s) => n + Buffer.byteLength(s.patch.newText), 0);
    expect(bytes).toBeLessThanOrEqual(LOG_TOTAL);
    expect(log.has(files[0]!)).toBe(false);
    expect(log.has(files.at(-1)!)).toBe(true);
  });

  it('an external write between Claude writes breaks the chain', () => {
    const first = run(['v0', 'v1']);
    const log = logTurn(first, turn('a.js', 'v1 edited elsewhere', 'v2'));
    expect(log.get('a.js')!.map((s) => s.from)).toEqual([textDigest('v1 edited elsewhere')]);
    expect(log.get('a.js')!.some((s) => s.from === textDigest('v0'))).toBe(false);
  });

  it('keeps at most LOG_STEPS steps per file, dropping the oldest', () => {
    const texts = Array.from({ length: LOG_STEPS + 6 }, (_, i) => `v${i}`);
    const steps = run(texts).get('a.js')!;
    expect(steps).toHaveLength(LOG_STEPS);
    expect(steps[0]!.from).toBe(textDigest('v5'));
    expect(steps.at(-1)!.to).toBe(textDigest(texts.at(-1)!));
  });

  it('keeps at most LOG_BYTES of patch text per file, dropping the oldest', () => {
    const chunk = Math.floor(FILE_CAP / 2);
    const texts = Array.from({ length: 6 }, (_, i) => String(i).repeat(chunk));
    const steps = run(texts).get('a.js')!;
    const bytes = steps.reduce((n, s) => n + Buffer.byteLength(s.patch.newText), 0);
    expect(bytes).toBeLessThanOrEqual(LOG_BYTES);
    expect(steps.length).toBe(Math.floor(LOG_BYTES / chunk));
    expect(steps.at(-1)!.to).toBe(textDigest(texts.at(-1)!));
  });

  it('the session logs each Claude turn and clears the log on close', async () => {
    const t = tempTalk();
    const session = new Session({ changed: () => {}, built: () => {} }, undefined, () => {}, 30);
    try {
      await session.open({ path: t.root, watch: false });
      const file = path.join(t.root, 'beats/line.js');
      const v0 = fs.readFileSync(file, 'utf8');
      for (const [i, after] of [`${v0}// 1`, `${v0}// 2`].entries()) {
        session.turnBegin(i + 1);
        session.claudeWillWrite('beats/line.js');
        fs.writeFileSync(file, after);
        await session.turnEnd();
      }
      const steps = session.writeLog('beats/line.js');
      expect(steps.map((s) => s.to)).toEqual([textDigest(`${v0}// 1`), textDigest(`${v0}// 2`)]);
      expect(steps[1]!.from).toBe(steps[0]!.to);
      fs.writeFileSync(file, 'edited elsewhere');
      session.turnBegin(3);
      session.claudeWillWrite('beats/line.js');
      fs.writeFileSync(file, `${v0}// 3`);
      await session.turnEnd();
      expect(session.writeLog('beats/line.js').map((s) => s.from)).toEqual([textDigest('edited elsewhere')]);
      await session.close();
      expect(session.writeLog('beats/line.js')).toEqual([]);
    } finally {
      await session.close();
      t.cleanup();
    }
  }, 60_000);

  it('marks a Claude change rebasable whenever the turn logs a step from its before-text', async () => {
    const t = tempTalk();
    const changed: ChangedParams[] = [];
    const session = new Session({ changed: (c) => changed.push(c), built: () => {} }, undefined, () => {}, 30);
    const rel = 'beats/line.js', file = path.join(t.root, rel);
    const claudeWrites = async (turn: number, text: string): Promise<ChangedParams> => {
      changed.length = 0;
      session.turnBegin(turn);
      session.claudeWillWrite(rel);
      session.expectWrite(rel, text, 'claude', 'pre');
      fs.writeFileSync(file, text);
      session.expectWrite(rel, text, 'claude', 'post');
      const c = await eventually(() => changed.find((x) => x.source === 'claude'), 8_000, 'talk.changed from claude');
      await session.turnEnd();
      return c;
    };
    try {
      await session.open({ path: t.root, watch: true });
      const v0 = fs.readFileSync(file, 'utf8');
      expect(await claudeWrites(1, `${v0}// 1`)).toEqual({ paths: [rel], source: 'claude', rebasable: [rel] });
      expect((await claudeWrites(2, `${v0}// 2`)).rebasable).toEqual([rel]);
      const held = `// hold\n${v0}// 2`;
      session.expectWrite(rel, held, 'app', 'pre');
      fs.writeFileSync(file, held);
      session.expectWrite(rel, held, 'app', 'post');
      await eventually(() => changed.find((x) => x.source === 'app'), 8_000, 'talk.changed from app');
      expect((await claudeWrites(3, `// hold\n${v0}// 3`)).rebasable).toEqual([rel]); // an app write between turns
      const log = (session as unknown as { talk: { writeLog: WriteLog } }).talk.writeLog.get(rel)!;
      expect(log.map((s) => s.from)).toEqual([textDigest(held)]);
      await session.close();
      fs.writeFileSync(file, 'edited while closed');
      await session.open({ path: t.root, watch: true });
      expect((await claudeWrites(3, `${v0}// 3`)).rebasable).toEqual([rel]); // a fresh log starts a chain
      (session as unknown as { talk: { writeLog: WriteLog } }).talk.writeLog = new Map([[rel, [{ from: 'x', to: 'y', patch: { file: rel, range: [0, 0], newText: '' } }]]]);
      expect(await claudeWrites(4, `${v0}// 4`)).toEqual({ paths: [rel], source: 'claude', rebasable: [rel] }); // the log ends elsewhere
    } finally {
      await session.close();
      t.cleanup();
    }
  }, 60_000);
});
