// The Connector inspector's model: what it shows for a connector path, and the attributes a
// From/To anchor, Route, Gap or Detach change writes (applied here by core's setSvgAttrs).
import { describe, expect, it } from 'vitest';
import type { CanvasSvgInfo } from '@sage/app-core/inspector-canvas';
import { deleteSvgParts, insertSvgElement, setSvgAttrs } from '../../../packages/core/src/edit-svg.ts';
import { applyPatches } from '../../../packages/core/src/patch.ts';
import {
  anchorChange, anchorChoices, canAttach, canDetach, connectorView, detachChange, gapChange, NAMED_ANCHORS, routeChange, type ConnectorChange,
} from '../src/renderer/src/thumbs/connector-model.ts';
import { attachEdit, headOffEdit, headOnEdit } from '../src/main/diagram/install.ts';
import { canHead } from '../src/shared/commands/diagram.ts';

const D = 'M 905 500 L 650 420';
const SCENE = `<svg id="lines"><path id="nl1" d="${D}" data-from="need1" data-to="bugchip" data-to-anchor="left" data-route="elbow"/></svg>`;

/** The scene after a change's attributes on #nl1, as core's setSvgAttrs writes them. */
const written = (c: ConnectorChange): string =>
  applyPatches(SCENE, setSvgAttrs({ path: 'scenes/s.html', text: SCENE }, 'nl1', c.attrs).patches);

const svg = (attrs: Record<string, string>, connector: CanvasSvgInfo['connector']): CanvasSvgInfo => ({
  kind: 'path', attrs, truncated: false, axisAligned: true, textEditable: false, connector,
  paint: { fill: 'none', stroke: '#000000', strokeWidth: 2, dash: 'none', cap: 'butt' },
});
const WIRE = { from: 'need1', to: 'bugchip', fromAnchor: 'auto', toAnchor: 'left', route: 'elbow' };

describe('connector model', () => {
  it('shows the ends, anchors, route and gap, and nothing for a plain path', () => {
    expect(connectorView(svg({ 'data-gap': '4' }, WIRE))).toStrictEqual({ ...WIRE, gap: 4 });
    expect(connectorView(svg({ 'data-gap': 'wide' }, WIRE))?.gap).toBe(0);
    // read as canvas.js gapOf reads it: an exponent is a number, and past the finite range it is 0
    expect(connectorView(svg({ 'data-gap': '1e1' }, WIRE))?.gap).toBe(10);
    expect(connectorView(svg({ 'data-gap': '1e999' }, WIRE))?.gap).toBe(0);
    expect(connectorView(svg({}, null))).toBeNull();
  });

  it('offers the named anchors, plus an end\'s own fractional anchor', () => {
    expect(anchorChoices('left')).toStrictEqual([...NAMED_ANCHORS]);
    expect(anchorChoices('0.25,0.5')).toStrictEqual([...NAMED_ANCHORS, '0.25,0.5']);
  });

  it('an anchor change writes the end\'s anchor and reroutes; auto removes it', () => {
    const top = anchorChange('from', 'top');
    expect(top).toStrictEqual({ attrs: { 'data-from-anchor': 'top' }, reroute: true });
    expect(written(top)).toContain('data-from-anchor="top"');
    const auto = anchorChange('to', 'auto');
    expect(auto).toStrictEqual({ attrs: { 'data-to-anchor': null }, reroute: true });
    expect(written(auto)).not.toContain('data-to-anchor');
  });

  it('a route change writes data-route and reroutes; straight, the default, removes it', () => {
    const curve = routeChange('curve');
    expect(curve).toStrictEqual({ attrs: { 'data-route': 'curve' }, reroute: true });
    expect(written(curve)).toContain('data-route="curve"');
    expect(written(routeChange('straight'))).not.toContain('data-route');
  });

  it('a gap change takes a non-negative number (0 removes it) and refuses others', () => {
    expect(gapChange(6)).toStrictEqual({ attrs: { 'data-gap': 6 }, reroute: true });
    expect(written(gapChange(6)!)).toContain('data-gap="6"');
    expect(gapChange(0)).toStrictEqual({ attrs: { 'data-gap': null }, reroute: true });
    expect(gapChange(-1)).toBeUndefined();
    expect(gapChange(Number.NaN)).toBeUndefined();
  });

  it('detach removes the end and its anchor and leaves d as it is', () => {
    const detach = detachChange('to');
    expect(detach).toStrictEqual({ attrs: { 'data-to': null, 'data-to-anchor': null }, reroute: false });
    const out = written(detach);
    expect(out).not.toContain('data-to');
    expect(out).toContain(`d="${D}"`);
    expect(out).toContain('data-from="need1"');
  });

  it('detach is offered only while the other end stays attached, as dragEnd keeps the last end', () => {
    const c = connectorView(svg({}, WIRE))!, toOnly = connectorView(svg({}, { ...WIRE, from: null }))!;
    expect([canDetach(c, 'from'), canDetach(c, 'to')]).toStrictEqual([true, true]);
    expect([canDetach(toOnly, 'from'), canDetach(toOnly, 'to')]).toStrictEqual([false, false]);
  });
});

describe('attaching a line and its arrowheads (C5.7)', () => {
  const LINE = '<svg id="needlines"><g stroke="#c7c7cc"><path id="nl1" d="M 905 500 L 650 420"/><path data-head-of="nl1" d="M 650 420 L 660 425 L 660 415 Z"/></g></svg>';
  const file = { path: 'scenes/dfb.html', text: LINE };
  const GUESS = { 'data-from': 'bugchip', 'data-from-anchor': '0.1333,0.5', 'data-to': 'need1', 'data-to-anchor': '0.8846,0.6' };

  it('offers Attach on a plain path only', () => {
    expect(canAttach(svg({ d: 'M 0 0 L 1 1' }, null))).toBe(true);
    expect(canAttach(svg({}, WIRE))).toBe(false);
    expect(canAttach({ ...svg({}, null), kind: 'line' })).toBe(false);
    // not nl1's own head, nor any closed shape path
    expect(canAttach(svg({ 'data-head-of': 'nl1', d: 'M 650 420 L 660 425 L 660 415' }, null))).toBe(false);
    expect(canAttach(svg({ d: 'M 650 420 L 660 425 L 660 415 Z' }, null))).toBe(false);
  });

  it('heads are offered only on a connector with an id, since data-head-of names it', () => {
    expect(canHead('nl1')).toBe(true);
    expect(canHead('lines>path')).toBe(false);
  });

  it('attach is one setSvgAttrs, no batch, that keeps nl1\'s id and d', () => {
    const op = attachEdit('nl1', GUESS)!;
    expect(op).toStrictEqual({ op: 'setSvgAttrs', args: { id: 'nl1', attrs: GUESS } });
    const out = applyPatches(LINE, setSvgAttrs(file, op.args.id, op.args.attrs).patches);
    expect(out).toContain('<path id="nl1" d="M 905 500 L 650 420" data-from="bugchip" data-from-anchor="0.1333,0.5" data-to="need1" data-to-anchor="0.8846,0.6"/>');
    // an id-less line goes by its address, which the edit gives an id
    expect(attachEdit('needlines>g>path', GUESS)?.args.id).toBe('needlines>g>path');
    expect(attachEdit('nl1', null)).toBeNull();
  });

  it('head on inserts one head path with an id; head off deletes an id-less head by its address', () => {
    const attrs = { id: 'nl1-head', d: 'M 650 420 L 660 425 L 660 415 Z', fill: '#c7c7cc', 'data-head-of': 'nl1', 'data-head': 'to' };
    const on = headOnEdit({ parent: 'needlines>g', attrs })!;
    expect(on).toStrictEqual({ op: 'insertSvgElement', args: { parent: 'needlines>g', tag: 'path', attrs } });
    expect(applyPatches(LINE, insertSvgElement(file, on.args).patches)).toContain('<path id="nl1-head" d="M 650 420 L 660 425 L 660 415 Z" fill="#c7c7cc" data-head-of="nl1" data-head="to"/>');
    expect(headOnEdit(null)).toBeNull();
    const off = headOffEdit('needlines>g>path:1')!;
    expect(off).toStrictEqual({ op: 'deleteSvgParts', args: { keys: ['needlines>g>path:1'] } });
    expect(applyPatches(LINE, deleteSvgParts(file, off.args.keys).patches)).not.toContain('data-head-of');
    expect(headOffEdit(null)).toBeNull();
  });
});
