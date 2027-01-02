import { describe, expect, it, vi } from 'vitest';
import { inverseForFiles, type EditOp, type EditResult, type Inverse } from '../src/edit-protocol.ts';
import { EditSession, editServiceFor, type EditService, type UndoEntry } from '../src/edit-session.ts';
import { rpcFault, SidecarError } from '../src/sidecar-client.ts';
import { ErrorCode } from '../src/sidecar-protocol.ts';

/** A fake sidecar: each edit/revert returns an inverse tagged with a counter, and records calls. */
class FakeEditService implements EditService {
  calls: string[] = [];
  conflicting = new Set<string>();
  failNextEdit: Error | undefined;
  private n = 0;

  private inverse(tag: string): Inverse {
    return { patches: [{ file: 'talk.json', range: [0, 1], newText: tag }], digests: { 'talk.json': 'a'.repeat(64) } };
  }

  async edit(op: EditOp): Promise<EditResult> {
    this.calls.push(`edit ${op.op}`);
    await Promise.resolve();
    if (this.failNextEdit) {
      const e = this.failNextEdit;
      this.failNextEdit = undefined;
      throw e;
    }
    if (op.op === 'setStyle' && Object.keys(op.args.style).length === 0) return { inverse: { patches: [], digests: {} }, changed: [], ok: true, diagnostics: [] };
    this.n += 1;
    return { inverse: this.inverse(`e${this.n}`), changed: ['talk.json'], ok: true, diagnostics: [] };
  }

  async revert(inv: Inverse): Promise<EditResult> {
    const tag = inv.patches[0]?.newText ?? '';
    this.calls.push(`revert ${tag}`);
    await Promise.resolve();
    if (this.conflicting.has(tag)) {
      throw rpcFault(ErrorCode.editConflict, 'talk.json changed', { files: ['talk.json'] });
    }
    this.n += 1;
    return { inverse: this.inverse(`r${this.n}`), changed: ['talk.json'], ok: true, diagnostics: [] };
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
    s.externalChange();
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
});
