import { describe, expect, it } from 'vitest';
import { canvasObject } from '@sage/app-core/inspector-canvas';
import type { ElementResult } from '@sage/app-core/build-protocol';
import { multiTitle, paintedMembers, setFillBorderOp, shownFillToken, unionMoveOp, unionOrigin } from '../src/renderer/src/layout/multi-model.ts';

/** A top-level absolute object: its CSS box is its stage box. */
const top = (id: string, left: number, top: number) =>
  canvasObject({ id, left, top, width: 300, height: 120, place: { stage: { x: left, y: top, w: 300, h: 120 }, unit: 1, flow: false } });
const need1 = top('need1', 330, 200);
const need2 = top('need2', 810, 160);
const pinned = canvasObject({ id: 'pinned', left: 10, top: 10, width: 50, height: 50, movable: false });
/** A block in the page flow: its CSS box reads left 0 / top 0 though it sits at (100, 500) on the stage. */
const flow = canvasObject({ id: 'flow', left: 0, top: 0, width: 200, height: 60, place: { stage: { x: 100, y: 500, w: 200, h: 60 }, unit: 1, flow: true } });
/** Absolute inside a container scaled by 2 and placed at (600, 300): left 20 is 40 stage px in. */
const nested = canvasObject({ id: 'nested', left: 20, top: 10, width: 50, height: 50, place: { stage: { x: 640, y: 320, w: 100, h: 100 }, unit: 2, flow: false } });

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

  it('moves a mixed set by one stage delta: the flow member goes relative, the nested one in its own px', () => {
    expect(unionOrigin([need1, flow, nested])).toEqual({ x: 100, y: 200 });
    expect(unionMoveOp([need1, flow, nested], { x: 170 })).toEqual({
      op: 'batch',
      args: {
        title: 'Move 3 Objects',
        ops: [
          { op: 'setStyle', args: { id: 'need1', style: { left: 400, top: 200 } } },
          { op: 'setStyle', args: { id: 'flow', style: { left: 70, top: 0, position: 'relative' } } },
          { op: 'setStyle', args: { id: 'nested', style: { left: 55, top: 10 } } },
        ],
      },
    });
  });

  it('refuses to move a set when a movable member has no stage place', () => {
    const unplaced = canvasObject({ id: 'unplaced', left: 0, top: 0, width: 10, height: 10 });
    expect(unionOrigin([need1, unplaced])).toBeUndefined();
    expect(() => unionMoveOp([need1, unplaced], { x: 400 })).toThrow(/did not report where every member sits/);
    expect(unionMoveOp([need1, pinned], { x: 400 })).toEqual({ op: 'setStyle', args: { id: 'need1', style: { left: 400, top: 200 } } });
  });

  it('reports the origin of the same set the move changes, skipping a member with a non-finite number', () => {
    const broken = canvasObject({ id: 'broken', left: Number.NaN, top: 0, width: 10, height: 10, place: { stage: { x: Number.NaN, y: 0, w: 10, h: 10 }, unit: 1, flow: false } });
    expect(unionOrigin([need1, need2, broken])).toEqual({ x: 330, y: 160 });
    expect(unionOrigin([broken])).toBeUndefined();
  });

  it('gives no edit when the union already starts there', () => {
    expect(unionMoveOp([need1, need2], { y: 160 })).toBeUndefined();
  });
});

describe('set Fill & Border', () => {
  const paint = (borderStyle: string) => ({ fill: '#ffffff', borderWidth: 2, borderStyle, borderColor: '#000000', radius: 0, opacity: 1 });
  const solid = canvasObject({ id: 'need1', paint: paint('solid') });
  const bare = canvasObject({ id: 'need2', paint: paint('none') });
  const arrow = canvasObject({ id: 'a1', tag: 'x-arrow', paint: paint('none') });

  it('sets solid with a border width on the painted member that draws no border', () => {
    expect(setFillBorderOp([solid, bare], { borderWidth: 3 })).toStrictEqual({ op: 'batch', args: { title: expect.any(String),
      ops: [{ op: 'setStyle', args: { id: 'need1', style: { borderWidth: 3 } } },
        { op: 'setStyle', args: { id: 'need2', style: { borderWidth: 3, borderStyle: 'solid' } } }] } });
  });

  it('sets solid only on the borderless members, so a dashed member keeps its dashes, in one batch', () => {
    const dashed = canvasObject({ id: 'need1', paint: paint('dashed') });
    expect(setFillBorderOp([dashed, bare], { borderColor: '#ff0000' })).toStrictEqual({ op: 'batch', args: { title: expect.any(String),
      ops: [{ op: 'setStyle', args: { id: 'need1', style: { borderColor: '#ff0000' } } },
        { op: 'setStyle', args: { id: 'need2', style: { borderColor: '#ff0000', borderStyle: 'solid' } } }] } });
  });

  it('leaves addresses out of the styled members', () => {
    const part = canvasObject({ id: 'g1>div.t', paint: paint('solid') });
    expect(paintedMembers([solid, part]).map((m) => m.id)).toEqual(['need1']);
  });

  it('marks the primary inline fill token only when the shown member is the primary', () => {
    const el: ElementResult = { scene: 'scenes/dfb.html', root: 'dfb', html: '<div id="need1" style="background:var(--a1)"></div>', ids: ['need1'], made: null, builds: [] };
    expect(shownFillToken(el, 'need1', 'need1')?.name).toBe('--a1');
    expect(shownFillToken(el, 'need2', 'need1')).toBeUndefined();
    expect(shownFillToken(el, 'need1', undefined)).toBeUndefined();
    expect(shownFillToken(null, 'need1', 'need1')).toBeUndefined();
  });

  it('leaves the style alone when every member has a border, and skips arrows', () => {
    expect(setFillBorderOp([solid, arrow], { borderColor: '#ff0000' })).toStrictEqual(
      { op: 'setStyle', args: { id: 'need1', style: { borderColor: '#ff0000' } } });
  });
});
