import { describe, expect, it, vi } from 'vitest';
import { inverseForFiles, type EditOp, type EditResult, type Inverse } from '../src/edit-protocol.ts';
import { EditSession, editServiceFor, type EditService, type UndoEntry } from '../src/edit-session.ts';
import { rpcFault, SidecarError } from '../src/sidecar-client.ts';
import { ErrorCode } from '../src/sidecar-protocol.ts';

/** A fake sidecar: each edit/revert returns an inverse tagged with a counter, and records calls. */
class FakeEditService implements EditService {
  calls: string[] = [];
  conflicting = new Set<string>();
  /** The EditConflict's data: undefined sends { files: [the entry's file] }, null sends none. */
  conflictData: { files: string[] } | null | undefined;
  failNextEdit: Error | undefined;
  /** The file a setText edit touches, by element id (default talk.json). */
  textFiles: Record<string, string> = {};
  /** Holds every edit until released (in-flight tests). */
  gate: Promise<void> | undefined;
  private n = 0;

  private inverse(tag: string, file = 'talk.json'): Inverse {
    return { patches: [{ file, range: [0, 1], newText: tag }], digests: { [file]: 'a'.repeat(64) } };
  }

  async edit(op: EditOp): Promise<EditResult> {
    this.calls.push(`edit ${op.op}`);
    await Promise.resolve();
    if (this.gate) await this.gate;
    if (this.failNextEdit) {
      const e = this.failNextEdit;
      this.failNextEdit = undefined;
      throw e;
    }
    if (op.op === 'setStyle' && Object.keys(op.args.style).length === 0) return { inverse: { patches: [], digests: {} }, changed: [], ok: true, diagnostics: [] };
    this.n += 1;
    const file = op.op === 'setText' ? this.textFiles[op.args.id] : undefined;
    return { inverse: this.inverse(`e${this.n}`, file), changed: [file ?? 'talk.json'], ok: true, diagnostics: [] };
  }

  async revert(inv: Inverse): Promise<EditResult> {
    const tag = inv.patches[0]?.newText ?? '';
    this.calls.push(`revert ${tag}`);
    await Promise.resolve();
    const file = inv.patches[0]?.file ?? 'talk.json';
    if (this.conflicting.has(tag)) {
      throw rpcFault(ErrorCode.editConflict, `${file} changed`, this.conflictData === null ? undefined : this.conflictData ?? { files: [file] });
    }
    this.n += 1;
    return { inverse: this.inverse(`r${this.n}`, file), changed: [file], ok: true, diagnostics: [] };
  }
}

const titles = (entries: readonly UndoEntry[]) => entries.map((e) => e.title);
const setHold = (hold: number): EditOp => ({ op: 'setHold', args: { ref: 'a.b', hold } });
const setNotes = (notes: string): EditOp => ({ op: 'setNotes', args: { ref: 'a.b', notes } });
const setText = (id: string, html: string): EditOp => ({ op: 'setText', args: { id, html } });

describe('EditSession', () => {
  it('applies, undoes and redoes', async () => {
    const fake = new FakeEditService();
    const s = new EditSession(fake);
    const applied: EditResult[] = [];
    s.onApplied = (r) => applied.push(r);

    await s.perform({ op: 'setHold', args: { ref: 'line.title', hold: 5.5 } });
    await s.perform({ op: 'setStyle', args: { id: 'c1-eye', style: { left: 160, top: 110 } } });
    expect(titles(s.undoStack)).toStrictEqual(['Set Hold', 'Move']);
    expect(s.undoTitle).toBe('Undo Move');
    expect(s.canRedo).toBe(false);

    await s.undo();
    expect(titles(s.undoStack)).toStrictEqual(['Set Hold']);
    expect(titles(s.redoStack)).toStrictEqual(['Move']);
    expect(s.redoTitle).toBe('Redo Move');
    await s.redo();
    expect(titles(s.undoStack)).toStrictEqual(['Set Hold', 'Move']);
    expect(s.redoStack).toHaveLength(0);
    // the redo entry carried the revert's inverse; undoing again sends the redo's inverse
    await s.undo();
    await s.undo();
    expect(s.canUndo).toBe(false);
    expect(s.redoStack).toHaveLength(2);
    expect(s.undoTitle).toBe('Undo');
    expect(fake.calls).toStrictEqual(['edit setHold', 'edit setStyle', 'revert e2', 'revert r3', 'revert r4', 'revert e1']);
    expect(applied).toHaveLength(6);
    expect(s.state.applied).toBe(6);
  });

  it('a new edit clears redo', async () => {
    const s = new EditSession(new FakeEditService());
    await s.perform(setNotes('x'));
    await s.undo();
    expect(s.canRedo).toBe(true);
    await s.perform(setNotes('y'));
    expect(s.canRedo).toBe(false);
    expect(s.undoStack).toHaveLength(1);
  });

  it('no-op edits leave no undo entry', async () => {
    const s = new EditSession(new FakeEditService());
    const r = await s.perform({ op: 'setStyle', args: { id: 'x', style: {} } });
    expect(r?.changed).toStrictEqual([]);
    expect(s.canUndo).toBe(false);
  });

  it('an external change clears the stacks', async () => {
    const s = new EditSession(new FakeEditService());
    await s.perform(setHold(1));
    await s.perform(setHold(2));
    await s.undo();
    expect(s.canUndo && s.canRedo).toBe(true);
    await s.externalChange();
    expect(s.canUndo || s.canRedo).toBe(false);
    expect(await s.undo()).toBeUndefined();
    expect(await s.redo()).toBeUndefined();
  });

  it('a conflict on undo clears history and says why', async () => {
    const fake = new FakeEditService();
    const s = new EditSession(fake);
    await s.perform(setText('h', 'x'));
    await s.perform(setText('h', 'y'));
    fake.conflicting = new Set(['e2']);
    expect(await s.undo()).toBeUndefined();
    expect(s.canUndo || s.canRedo).toBe(false);
    expect(s.lastError).toContain('changed outside the app');
    expect(s.lastError).toContain('undone');
    // the next successful edit clears the message
    await s.perform(setText('h', 'z'));
    expect(s.lastError).toBeUndefined();
    expect(s.undoStack).toHaveLength(1);
  });

  it('a conflict on redo says redone', async () => {
    const fake = new FakeEditService();
    const s = new EditSession(fake);
    await s.perform(setText('h', 'x'));
    await s.undo();
    fake.conflicting = new Set(['r2']);
    expect(await s.redo()).toBeUndefined();
    expect(s.lastError).toContain('redone');
  });

  it('an external change to some files keeps the disjoint entries', async () => {
    const fake = new FakeEditService();
    fake.textFiles = { eye: 'scenes/c5.html', ear: 'scenes/c6.html' };
    const s = new EditSession(fake);
    await s.perform(setText('eye', 'x'));
    await s.perform(setHold(1));
    await s.perform(setText('ear', 'y'));
    expect(await s.externalChange(['scenes/c6.html'])).toBe(1);
    expect(titles(s.undoStack)).toStrictEqual(['Edit Text', 'Set Hold']);
    expect(s.state.lastPruned).toBe(1);
    // the kept entries still undo
    await s.undo();
    await s.undo();
    expect(fake.calls.slice(-2)).toStrictEqual(['revert e2', 'revert e1']);
    expect(await s.externalChange(['elsewhere.css'])).toBe(0);
    expect(s.redoStack).toHaveLength(2);
    expect(s.state.lastPruned).toBe(0);
  });

  it('an external change waits for an in-flight edit and prunes it too', async () => {
    const fake = new FakeEditService();
    let release = () => {};
    fake.gate = new Promise((r) => { release = r; });
    const s = new EditSession(fake);
    const edit = s.perform(setHold(1));
    const dropped = s.externalChange(['talk.json']);
    release();
    await edit;
    expect(await dropped).toBe(1);
    expect(s.canUndo).toBe(false);
  });

  it('an external change without paths clears and counts', async () => {
    const s = new EditSession(new FakeEditService());
    await s.perform(setHold(1));
    await s.perform(setHold(2));
    await s.undo();
    expect(await s.externalChange()).toBe(2);
    expect(s.state.lastPruned).toBe(2);
  });

  it('a conflict with files prunes only those files', async () => {
    const fake = new FakeEditService();
    fake.textFiles = { eye: 'scenes/c5.html', ear: 'scenes/c6.html' };
    const s = new EditSession(fake);
    await s.perform(setText('eye', 'x'));
    await s.perform(setText('ear', 'y'));
    fake.conflicting = new Set(['e2']);
    expect(await s.undo()).toBeUndefined();
    expect(titles(s.undoStack)).toStrictEqual(['Edit Text']);
    expect(s.undoStack[0]!.inverse.patches[0]!.file).toBe('scenes/c5.html');
    expect(s.state.lastPruned).toBe(1);
    expect(s.lastError).toContain('1 history entry');
    expect(await s.undo()).toBeDefined();
  });

  it('a conflict naming other files still drops the refused entry and its dependents', async () => {
    const fake = new FakeEditService();
    fake.textFiles = { eye: 'scenes/c5.html', ear: 'scenes/c6.html' };
    fake.conflictData = { files: ['other.css'] };
    const s = new EditSession(fake);
    await s.perform(setText('eye', 'x'));
    await s.perform(setText('ear', 'y'));
    await s.perform(setText('ear', 'z'));
    fake.conflicting = new Set(['e3']);
    expect(await s.undo()).toBeUndefined();
    expect(titles(s.undoStack)).toStrictEqual(['Edit Text']);
    expect(s.undoStack[0]!.inverse.patches[0]!.file).toBe('scenes/c5.html');
    expect(s.state.lastPruned).toBe(2);
    expect(s.lastError).toContain('2 history entries');
  });

  it('a refused redo drops only the redo entry and names no undo entry', async () => {
    const fake = new FakeEditService();
    fake.textFiles = { eye: 'scenes/c5.html', ear: 'scenes/c6.html' };
    const s = new EditSession(fake);
    await s.perform(setText('eye', 'x'));
    await s.perform(setText('ear', 'y'));
    await s.undo();
    fake.conflicting = new Set(['r3']);
    expect(await s.redo()).toBeUndefined();
    expect(s.undoStack).toHaveLength(1);
    expect(s.undoStack[0]!.inverse.patches[0]!.file).toBe('scenes/c5.html');
    expect(s.canRedo).toBe(false);
    expect(s.state.lastPruned).toBe(1);
    expect(s.lastError).toBe('The talk changed outside the app since that edit, so it cannot be redone. Dropped 1 history entry.');
  });

  it('a conflict publishes the pruned stacks and its message in one snapshot', async () => {
    const fake = new FakeEditService();
    fake.textFiles = { eye: 'scenes/c5.html', ear: 'scenes/c6.html' };
    const s = new EditSession(fake);
    await s.perform(setText('eye', 'x'));
    await s.perform(setText('ear', 'y'));
    fake.conflicting = new Set(['e2']);
    const seen: { pruned: number; undo: number; error: string | undefined }[] = [];
    s.subscribe((st) => seen.push({ pruned: st.lastPruned, undo: st.undoStack.length, error: st.lastError }));
    await s.undo();
    const changed = seen.filter((v) => v.pruned === 1 || v.undo === 1 || v.error !== undefined);
    expect(changed.length).toBeGreaterThan(0);
    for (const v of changed) {
      expect(v.pruned).toBe(1);
      expect(v.undo).toBe(1);
      expect(v.error).toContain('1 history entry');
    }
  });

  it('a conflict without data clears history', async () => {
    const fake = new FakeEditService();
    fake.textFiles = { eye: 'scenes/c5.html', ear: 'scenes/c6.html' };
    fake.conflictData = null;
    const s = new EditSession(fake);
    await s.perform(setText('eye', 'x'));
    await s.perform(setText('ear', 'y'));
    fake.conflicting = new Set(['e2']);
    expect(await s.undo()).toBeUndefined();
    expect(s.canUndo || s.canRedo).toBe(false);
    expect(s.state.lastPruned).toBe(2);
    expect(s.lastError).toContain('history cleared');
  });

  it('edit failures keep the stack and report the core message', async () => {
    const fake = new FakeEditService();
    const s = new EditSession(fake);
    await s.perform(setHold(1));
    fake.failNextEdit = rpcFault(ErrorCode.editFailed, 'no element #x in any scene file');
    expect(await s.perform(setText('x', 'y'))).toBeUndefined();
    expect(s.lastError).toBe('Cannot edit: no element #x in any scene file');
    expect(s.undoStack).toHaveLength(1);
  });

  it('describes other failures plainly', async () => {
    const fake = new FakeEditService();
    const s = new EditSession(fake);
    fake.failNextEdit = rpcFault(ErrorCode.internalError, 'boom');
    await s.perform(setHold(1));
    expect(s.lastError).toBe('boom');
    fake.failNextEdit = new SidecarError({ kind: 'notRunning' });
    await s.perform(setHold(1));
    expect(s.lastError).toBe('The sidecar is not running.');
    fake.failNextEdit = 'plain' as unknown as Error;
    await s.perform(setHold(1));
    expect(s.lastError).toBe('plain');
    expect(EditSession.isConflict(new Error('x'))).toBe(false);
    expect(EditSession.describe(new Error('oops'))).toBe('oops');
  });

  it('a failed undo that is not a conflict keeps the history', async () => {
    const fake = new FakeEditService();
    const s = new EditSession(fake);
    await s.perform(setHold(1));
    fake.revert = () => Promise.reject(rpcFault(ErrorCode.internalError, 'disk full'));
    expect(await s.undo()).toBeUndefined();
    expect(s.lastError).toBe('disk full');
    expect(s.undoStack).toHaveLength(1);
  });

  it('edits run in order', async () => {
    const fake = new FakeEditService();
    const s = new EditSession(fake);
    const a = s.perform(setHold(1));
    const b = s.perform(setNotes('n'));
    const c = s.undo();
    expect(s.state.busy).toBe(true);
    await Promise.all([a, b, c]);
    expect(fake.calls).toHaveLength(3);
    expect(fake.calls[2]).toMatch(/^revert/);
    expect(s.undoStack).toHaveLength(1);
    expect(s.state.busy).toBe(false);
  });

  it('without a service nothing happens', async () => {
    const s = new EditSession();
    expect(await s.perform({ op: 'deleteBeat', args: { ref: 'a.b' } })).toBeUndefined();
    expect(s.lastError).toBe('No talk is open for editing.');
    expect(await s.undo()).toBeUndefined();
    s.service = new FakeEditService();
    expect(await s.perform(setHold(1))).toBeDefined();
  });

  it('performOther puts another method\'s edit on the undo stack', async () => {
    const s = new EditSession(new FakeEditService());
    const result = { name: 'dark', inverse: { patches: [{ file: 'theme.css', range: [0, 0] as [number, number], newText: 't' }], digests: {} } };
    const out = await s.performOther('Apply Theme', async () => result, (r): EditResult => ({ inverse: r.inverse, changed: ['theme.css'], ok: true, diagnostics: [] }));
    expect(out).toBe(result);
    expect(titles(s.undoStack)).toStrictEqual(['Apply Theme']);
    expect(s.state.applied).toBe(1);
    // an empty inverse leaves no entry
    await s.performOther('Nothing', async () => 1, (): EditResult => ({ inverse: { patches: [], digests: {} }, changed: [], ok: true, diagnostics: [] }));
    expect(s.undoStack).toHaveLength(1);
    // failures are rethrown and recorded
    await expect(s.performOther('Bad', async () => { throw new Error('nope'); }, () => { throw new Error('unreachable'); })).rejects.toThrow('nope');
    expect(s.lastError).toBe('nope');
  });

  it('reset forgets everything', async () => {
    const fake = new FakeEditService();
    const s = new EditSession(fake);
    await s.perform(setHold(1));
    fake.failNextEdit = new Error('x');
    await s.perform(setHold(2));
    expect(s.lastError).toBe('x');
    s.reset();
    expect(s.canUndo).toBe(false);
    expect(s.lastError).toBeUndefined();
  });

  it('snapshots are immutable and subscribers are notified', async () => {
    const s = new EditSession(new FakeEditService());
    const before = s.state;
    const listener = vi.fn();
    const off = s.subscribe(listener);
    await s.perform(setHold(1));
    expect(before.undoStack).toHaveLength(0);
    expect(s.state).not.toBe(before);
    expect(listener).toHaveBeenCalled();
    const calls = listener.mock.calls.length;
    off();
    await s.perform(setHold(2));
    expect(listener).toHaveBeenCalledTimes(calls);
  });

  it('editServiceFor sends talk.edit and talk.revert through a client', async () => {
    const seen: string[] = [];
    const client = {
      call: async (method: string) => {
        seen.push(method);
        return { inverse: { patches: [], digests: {} }, changed: [], ok: true, diagnostics: [] };
      },
    };
    const svc = editServiceFor(client as never);
    await svc.edit(setHold(1));
    await svc.revert({ patches: [], digests: {} });
    expect(seen).toStrictEqual(['talk.edit', 'talk.revert']);
  });

  it('inverseForFiles keeps only the patches and digests of the chosen files', () => {
    const inv: Inverse = {
      patches: [
        { file: 'scenes/line.html', range: [10, 12], newText: 'a' },
        { file: 'beats/line.js', range: [1, 2], newText: 'b' },
        { file: 'scenes/line.html', range: [1, 3], newText: 'c' },
      ],
      digests: { 'scenes/line.html': 'h'.repeat(64), 'beats/line.js': 'j'.repeat(64) },
    };
    expect(inverseForFiles(inv, ['scenes/line.html'])).toStrictEqual({
      patches: [inv.patches[0], inv.patches[2]],
      digests: { 'scenes/line.html': 'h'.repeat(64) },
    });
    expect(inverseForFiles(inv, ['missing.js'])).toStrictEqual({ patches: [], digests: {} });
    expect(inverseForFiles(inv, ['beats/line.js', 'scenes/line.html'])).toStrictEqual(inv);
    expect(inv.patches).toHaveLength(3);
  });

  describe('performRevert', () => {
    /** The inverse of Claude's write to `file`, as inverseForFiles hands it over. */
    const claudeInverse = (file: string, tag = 'c'): Inverse => ({ patches: [{ file, range: [0, 1], newText: tag }], digests: { [file]: 'b'.repeat(64) } });

    it('the pushed entry re-applies Claude\'s work', async () => {
      const fake = new FakeEditService();
      const s = new EditSession(fake);
      await s.perform(setHold(1));
      const r = await s.performRevert(claudeInverse('scenes/c5.html'));
      expect(r.changed).toStrictEqual(['scenes/c5.html']);
      expect(titles(s.undoStack)).toStrictEqual(['Set Hold', 'Revert Claude\'s changes']);
      expect(s.undoStack[1]!.inverse).toStrictEqual(r.inverse);
      expect(s.state.applied).toBe(2);
      await s.undo();
      expect(fake.calls.at(-1)).toBe(`revert ${r.inverse.patches[0]!.newText}`);
      expect(titles(s.redoStack)).toStrictEqual(['Revert Claude\'s changes']);
    });

    it('a conflict leaves the stacks and is rethrown', async () => {
      const fake = new FakeEditService();
      fake.textFiles = { eye: 'scenes/c5.html' };
      const s = new EditSession(fake);
      await s.perform(setHold(1));
      await s.perform(setText('eye', 'x'));
      await s.undo();
      fake.failNextEdit = new Error('boom');
      await s.perform(setHold(2)).catch(() => undefined);
      const before = s.state;
      expect(before.lastError).toBe('boom');
      expect(before.redoStack[0]!.inverse.patches[0]!.file).toBe('scenes/c5.html');
      fake.conflicting = new Set(['c']);
      const error = await s.performRevert(claudeInverse('scenes/c5.html')).catch((e: unknown) => e);
      expect(EditSession.isConflict(error)).toBe(true);
      expect(s.undoStack).toBe(before.undoStack);
      expect(s.redoStack).toBe(before.redoStack);
      expect(s.redoStack).toHaveLength(1);
      expect(s.state.lastPruned).toBe(before.lastPruned);
      expect(s.state.lastError).toBe(before.lastError);
      expect(s.state.busy).toBe(false);
    });

    it('prunes redo by the reverted files and keeps unrelated redo', async () => {
      const fake = new FakeEditService();
      fake.textFiles = { eye: 'scenes/c5.html', ear: 'scenes/c6.html' };
      const s = new EditSession(fake);
      await s.perform(setText('eye', 'x'));
      await s.perform(setText('ear', 'y'));
      await s.undo();
      await s.undo();
      expect(s.redoStack).toHaveLength(2);
      await s.performRevert(claudeInverse('scenes/c6.html'));
      expect(s.redoStack).toHaveLength(1);
      expect(s.redoStack[0]!.inverse.patches[0]!.file).toBe('scenes/c5.html');
      expect(s.state.lastPruned).toBe(1);
    });

    it('runs after queued edits and fails plainly without a talk', async () => {
      const fake = new FakeEditService();
      const s = new EditSession(fake);
      const a = s.perform(setHold(1));
      const b = s.performRevert(claudeInverse('talk.json'));
      await Promise.all([a, b]);
      expect(fake.calls).toStrictEqual(['edit setHold', 'revert c']);
      s.service = undefined;
      await expect(s.performRevert(claudeInverse('talk.json'))).rejects.toThrow('No talk is open for editing.');
    });
  });
});
