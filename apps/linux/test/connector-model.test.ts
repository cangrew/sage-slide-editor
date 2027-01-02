// The Connector inspector's model: what it shows for a connector path, and the attributes a
// From/To anchor, Route, Gap or Detach change writes (applied here by core's setSvgAttrs).
import { describe, expect, it } from 'vitest';
import type { CanvasSvgInfo } from '@sage/app-core/inspector-canvas';
import { setSvgAttrs } from '../../../packages/core/src/edit-svg.ts';
import { applyPatches } from '../../../packages/core/src/patch.ts';
import {
  anchorChange, anchorChoices, canDetach, connectorView, detachChange, gapChange, NAMED_ANCHORS, routeChange, type ConnectorChange,
} from '../src/renderer/src/thumbs/connector-model.ts';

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
