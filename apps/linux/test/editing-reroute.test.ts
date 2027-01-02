// EditingController rerouting (C5.4): a geometry setStyle on an element with connectors, from the
// inspector, a menu, a moveMany, a rotate or a rotateMany, goes out as one batch with each connector's d.
import { describe, expect, it } from 'vitest';
import type { RerouteChange, RerouteWire } from '../src/main/canvas/canvas-bridge.ts';
import { editingHarness, item, settle } from './helpers/editing-harness.ts';

const canvas = (m: Record<string, unknown>) => ({ kind: 'canvas', ...m });

/** The harness with a page whose connectors follow `wired` (element id to its connectors' new d). */
function rerouting(wired: Record<string, RerouteWire[]>, items = [item('need1'), item('need2')]) {
  const h = editingHarness({ items, primary: items[0]!.id });
  const asked: RerouteChange[][] = [];
  Object.assign(h.bridge, {
    rerouteFor: async (changes: readonly RerouteChange[]) => { asked.push([...changes]); return changes.flatMap((c) => wired[c.id] ?? []); },
  });
  return { ...h, asked };
}

/** Selects `ids` as a set first: a moveMany or rotateMany of members not selected here is dropped. */
function selectSet(h: ReturnType<typeof rerouting>, ids: readonly string[]) {
  const members = ids.map((id) => item(id));
  h.store.patch('editing', { selection: members[0]!, multi: members });
}

const wire = (id: string, d: string) => ({ op: 'setSvgAttrs', args: { id, attrs: { d } } });

describe('rerouting a geometry edit', () => {
  it('gives a batch for an X change in the inspector on an attached element', async () => {
    // Arrange
    const h = rerouting({ need1: [{ id: 'nl1', d: 'M 920 510 L 650 420' }] });
    const move = { op: 'setStyle', args: { id: 'need1', style: { left: 900 } } } as const;
    // Act
    await h.ctl.apply(move);
    // Assert
    expect(h.asked).toEqual([[{ id: 'need1', style: { left: 900 } }]]);
    expect(h.ops).toEqual([{ op: 'batch', args: { title: 'Move', ops: [move, wire('nl1', 'M 920 510 L 650 420')] } }]);
  });

  it('keeps a plain setStyle when no connector is attached, and never asks for text or paint edits', async () => {
    // Arrange
    const h = rerouting({});
    const move = { op: 'setStyle', args: { id: 'need2', style: { top: 40 } } } as const;
    // Act
    await h.ctl.apply(move);
    await h.ctl.apply({ op: 'setStyle', args: { id: 'need1', style: { color: '#ff0000' } } });
    await h.ctl.apply({ op: 'setStyle', args: { id: 'card>div.t', style: { left: 1 } } });
    // Assert
    expect(h.ops[0]).toEqual(move);
    expect(h.asked).toEqual([[{ id: 'need2', style: { top: 40 } }]]);
  });

  it('extends a moveMany batch with the connectors of every member', async () => {
    // Arrange
    const h = rerouting({ need1: [{ id: 'nl1', d: 'M 1 1 L 2 2' }], need2: [{ id: 'nl2', d: 'M 3 3 L 4 4' }] });
    selectSet(h, ['need1', 'need2']);
    // Act
    h.ctl.canvasMessage(canvas({ type: 'moveMany', items: [{ id: 'need1', left: 10, top: 20 }, { id: 'need2', left: 30, top: 40 }] }));
    await settle();
    // Assert
    expect(h.ops).toEqual([{ op: 'batch', args: { title: 'Move 2 Objects', ops: [
      { op: 'setStyle', args: { id: 'need1', style: { left: 10, top: 20 } } },
      { op: 'setStyle', args: { id: 'need2', style: { left: 30, top: 40 } } },
      wire('nl1', 'M 1 1 L 2 2'), wire('nl2', 'M 3 3 L 4 4'),
    ] } }]);
  });

  it('gives one batch with the connector d for a rotate of an attached element', async () => {
    // Arrange
    const h = rerouting({ bugchip: [{ id: 'nl1', d: 'M 5 5 L 6 6' }] }, [item('bugchip', { rotatable: true })]);
    h.store.patch('editing', { selection: item('bugchip', { rotatable: true }) });
    // Act
    h.ctl.canvasMessage(canvas({ type: 'rotate', id: 'bugchip', rotate: 30 }));
    await settle();
    // Assert
    expect(h.asked).toEqual([[{ id: 'bugchip', style: { rotate: 30 } }]]);
    expect(h.ops).toEqual([{ op: 'batch', args: { title: 'Rotate', ops: [
      { op: 'setStyle', args: { id: 'bugchip', style: { rotate: 30 } } }, wire('nl1', 'M 5 5 L 6 6'),
    ] } }]);
  });

  it('extends a rotateMany batch, and leaves a batch that already reroutes alone', async () => {
    // Arrange
    const h = rerouting({ need2: [{ id: 'nl2', d: 'M 7 7 L 8 8' }] });
    selectSet(h, ['need1', 'need2']);
    // Act
    h.ctl.canvasMessage(canvas({ type: 'rotateMany', items: [{ id: 'need1', left: 600, top: 0, rotate: 90 }, { id: 'need2', left: 200, top: 500, rotate: 90 }] }));
    await settle();
    h.ctl.canvasMessage(canvas({ type: 'move', id: 'need2', left: 5, top: 6, reroute: [{ id: 'nl2', d: 'M 0 0 L 1 1' }] }));
    await settle();
    // Assert
    expect(h.ops[0]).toEqual({ op: 'batch', args: { title: 'Rotate 2 Objects', ops: [
      { op: 'setStyle', args: { id: 'need1', style: { left: 600, top: 0, rotate: 90 } } },
      { op: 'setStyle', args: { id: 'need2', style: { left: 200, top: 500, rotate: 90 } } },
      wire('nl2', 'M 7 7 L 8 8'),
    ] } });
    expect(h.ops[1]).toEqual({ op: 'batch', args: { title: 'Move', ops: [{ op: 'setStyle', args: { id: 'need2', style: { left: 5, top: 6 } } }, wire('nl2', 'M 0 0 L 1 1')] } });
    expect(h.asked).toHaveLength(1);
  });

  it('hands a move waiting on rerouteFor to the EditSession before an undo pressed right after it', async () => {
    // Arrange
    const h = rerouting({});
    const log: string[] = [];
    const service = h.ctl.edits.service!;
    h.ctl.edits.service = {
      edit: async (op) => { log.push(`edit ${op.op === 'setStyle' ? Object.keys(op.args.style).join() : op.op}`); return service.edit(op); },
      revert: async (inverse) => { log.push('revert'); return service.revert(inverse); },
    };
    await h.ctl.apply({ op: 'setStyle', args: { id: 'need1', style: { color: '#ff0000' } } });
    Object.assign(h.bridge, { rerouteFor: async () => { await settle(); await settle(); return []; } });
    // Act
    h.ctl.canvasMessage(canvas({ type: 'move', id: 'need1', left: 5, top: 6 }));
    await h.ctl.undo();
    // Assert
    expect(log).toEqual(['edit color', 'edit left,top', 'revert']);
  });

  it('sends the plain moveMany and reloads the canvas when its reroutes would pass MAX_BATCH_OPS or the answer is bad', async () => {
    // Arrange
    const ids = Array.from({ length: 101 }, (_, i) => `n${i}`);
    const h = rerouting(Object.fromEntries(ids.map((id) => [id, [{ id: `w${id}`, d: 'M 0 0 L 1 1' }]])), ids.map((id) => item(id)));
    selectSet(h, ids);
    const moveMany = canvas({ type: 'moveMany', items: ids.map((id) => ({ id, left: 1, top: 2 })) });
    // Act
    h.ctl.canvasMessage(moveMany);
    await settle();
    Object.assign(h.bridge, { rerouteFor: async () => null });
    h.ctl.canvasMessage(canvas({ type: 'move', id: 'n0', left: 5, top: 6 }));
    await settle();
    // Assert
    expect(h.ops[0]).toMatchObject({ op: 'batch', args: { title: 'Move 101 Objects' } });
    expect((h.ops[0] as { args: { ops: unknown[] } }).args.ops).toHaveLength(101);
    expect(h.ops[1]).toEqual({ op: 'setStyle', args: { id: 'n0', style: { left: 5, top: 6 } } });
    expect(h.calls.filter((c) => c[0] === 'reload')).toHaveLength(2);
  });
});
