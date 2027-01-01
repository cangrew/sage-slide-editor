// ClaudeTurnRecorder: pre-images of the files Claude writes during one turn, with exclusions.
import { beforeEach, describe, expect, it } from 'vitest';
import { ClaudeTurnRecorder, FILE_CAP, TURN_CAP } from '../src/claude/turn.ts';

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
