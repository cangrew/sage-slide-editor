import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Inverse } from '../src/edit-protocol.ts';
import type { UndoEntry } from '../src/edit-session.ts';
import { pruneStacks } from '../src/undo-prune.ts';

const entry = (title: string, ...files: string[]): UndoEntry => ({
  title,
  inverse: { patches: [], digests: Object.fromEntries(files.map((f) => [f, 'x'])) },
});
const titles = (s: readonly UndoEntry[]) => s.map((e) => e.title);

describe('pruneStacks table cases', () => {
  it('keeps everything when the changed paths are disjoint', () => {
    const undo = [entry('u1', 'a'), entry('u2', 'b')];
    const redo = [entry('r1', 'b')];
    const r = pruneStacks(undo, redo, ['c']);
    expect(titles(r.undo)).toEqual(['u1', 'u2']);
    expect(titles(r.redo)).toEqual(['r1']);
    expect(r.dropped).toBe(0);
  });

  it('drops an entry that touches a changed path directly', () => {
    const r = pruneStacks([entry('u1', 'a'), entry('u2', 'b')], [], ['b']);
    expect(titles(r.undo)).toEqual(['u1']);
    expect(r.dropped).toBe(1);
  });

  it('drops deeper entries that share a file with a dropped one, transitively', () => {
    const undo = [entry('u1', 'c'), entry('u2', 'b', 'c'), entry('u3', 'a', 'b'), entry('u4', 'd')];
    const r = pruneStacks(undo, [], ['a']);
    expect(titles(r.undo)).toEqual(['u4']);
    expect(r.dropped).toBe(3);
  });

  it('keeps a deeper entry when the shared file only appears below it', () => {
    const r = pruneStacks([entry('u1', 'b'), entry('u2', 'a')], [], ['b']);
    expect(titles(r.undo)).toEqual(['u2']);
  });

  it('prunes the redo stack with its own scan', () => {
    const undo = [entry('u1', 'a')];
    const redo = [entry('r1', 'b'), entry('r2', 'a', 'b'), entry('r3', 'c')];
    const r = pruneStacks(undo, redo, ['a']);
    expect(titles(r.undo)).toEqual([]);
    expect(titles(r.redo)).toEqual(['r3']);
    expect(r.dropped).toBe(3);
  });

  it('keeps only the topmost entry touching a rebasable file and prunes below it, transitively', () => {
    const undo = [entry('u1', 'c'), entry('u2', 'b', 'c'), entry('u3', 'a', 'b'), entry('u4', 'a'), entry('u5', 'd')];
    const r = pruneStacks(undo, [entry('r1', 'a'), entry('r2', 'a')], [], ['a']);
    expect(titles(r.undo)).toEqual(['u4', 'u5']);
    expect(titles(r.redo)).toEqual(['r2']);
    expect(r.dropped).toBe(4);
  });

  it('returns empty stacks for empty input and keeps all for no paths', () => {
    expect(pruneStacks([], [], ['a'])).toEqual({ undo: [], redo: [], dropped: 0 });
    const undo = [entry('u1', 'a')];
    expect(pruneStacks(undo, [], [])).toEqual({ undo, redo: [], dropped: 0 });
  });
});

// A seeded simulation over three in-memory files: whole-file patches, a fake revert that
// refuses any inverse whose digests do not match the current bytes, and random person edits,
// undos, redos and outside changes. Every undo or redo left after a prune must apply.
const FILES = ['talk.json', 'a.jsx', 'b.jsx'] as const;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

type Files = Readonly<Record<string, string>>;

/** Writes `next` over `files`, returning the new files and the inverse that restores them. */
function write(files: Files, next: Files): { files: Files; inverse: Inverse } {
  const touched = Object.keys(next);
  return {
    files: { ...files, ...next },
    inverse: {
      patches: touched.map((f) => ({ file: f, range: [0, next[f]!.length] as [number, number], newText: files[f]! })),
      digests: Object.fromEntries(touched.map((f) => [f, sha(next[f]!)])),
    },
  };
}

function fakeRevert(files: Files, inv: Inverse): { files: Files; inverse: Inverse } {
  for (const p of inv.patches) {
    if (inv.digests[p.file] !== sha(files[p.file]!)) throw new Error(`EditConflict on ${p.file}`);
  }
  return write(files, Object.fromEntries(inv.patches.map((p) => [p.file, p.newText])));
}

function pickFiles(rand: () => number): string[] {
  const picked = FILES.filter(() => rand() < 0.4);
  return picked.length > 0 ? picked : [FILES[Math.floor(rand() * FILES.length)]!];
}

describe('pruneStacks seeded simulation', () => {
  it.each([1, 2, 3, 42, 1234])('every surviving entry reverts cleanly (seed %i)', (seed) => {
    const rand = mulberry32(seed);
    let files: Files = Object.fromEntries(FILES.map((f) => [f, `${f}:0`]));
    let undo: readonly UndoEntry[] = [];
    let redo: readonly UndoEntry[] = [];
    let prunes = 0;
    for (let i = 0; i < 400; i += 1) {
      const roll = rand();
      const stamp = (fs: string[], who: string) => Object.fromEntries(fs.map((f) => [f, `${f}:${who}${i}`]));
      if (roll < 0.35) {
        const w = write(files, stamp(pickFiles(rand), 'p'));
        files = w.files;
        undo = [...undo, { title: `e${i}`, inverse: w.inverse }];
        redo = [];
      } else if (roll < 0.6 && undo.length > 0) {
        const r = fakeRevert(files, undo.at(-1)!.inverse);
        files = r.files;
        redo = [...redo, { title: undo.at(-1)!.title, inverse: r.inverse }];
        undo = undo.slice(0, -1);
      } else if (roll < 0.8 && redo.length > 0) {
        const r = fakeRevert(files, redo.at(-1)!.inverse);
        files = r.files;
        undo = [...undo, { title: redo.at(-1)!.title, inverse: r.inverse }];
        redo = redo.slice(0, -1);
      } else if (roll >= 0.8) {
        const paths = pickFiles(rand);
        files = { ...files, ...stamp(paths, 'c') };
        const before = undo.length + redo.length;
        const p = pruneStacks(undo, redo, paths);
        expect(p.dropped).toBe(before - p.undo.length - p.redo.length);
        prunes += p.dropped;
        undo = p.undo;
        redo = p.redo;
      }
    }
    // Drain both directions on copies: every kept entry must still apply byte for byte.
    let drained = files;
    for (const e of [...undo].reverse()) drained = fakeRevert(drained, e.inverse).files;
    drained = files;
    for (const e of [...redo].reverse()) drained = fakeRevert(drained, e.inverse).files;
    expect(prunes).toBeGreaterThan(0);
  });
});
