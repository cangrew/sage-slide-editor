import { describe, expect, it } from 'vitest';
import { canvasObject } from '@sage/app-core/inspector-canvas';
import { multiTitle, unionMoveOp, unionOrigin } from '../src/renderer/src/layout/multi-model.ts';

const need1 = canvasObject({ id: 'need1', left: 330, top: 200, width: 300, height: 120 });
const need2 = canvasObject({ id: 'need2', left: 810, top: 160, width: 300, height: 120 });
const pinned = canvasObject({ id: 'pinned', left: 10, top: 10, width: 50, height: 50, movable: false });

describe('multi inspector model', () => {
  it('names the set by its size (the D7.2 header check)', () => {
    expect(multiTitle(2)).toBe('2 objects');
    expect(multiTitle(5)).toBe('5 objects');
  });

  it('reports the union origin of the movable members only', () => {
    expect(unionOrigin([need1, need2, pinned])).toEqual({ x: 330, y: 160 });
    expect(unionOrigin([pinned])).toBeUndefined();
  });

  it('moves the set as one batch so its union starts at the new X', () => {
    expect(unionMoveOp([need1, need2, pinned], { x: 400 })).toEqual({
      op: 'batch',
      args: {
        title: 'Move 2 Objects',
        ops: [
          { op: 'setStyle', args: { id: 'need1', style: { left: 400, top: 200 } } },
          { op: 'setStyle', args: { id: 'need2', style: { left: 880, top: 160 } } },
        ],
      },
    });
  });

  it('gives no edit when the union already starts there', () => {
    expect(unionMoveOp([need1, need2], { y: 160 })).toBeUndefined();
  });
});
