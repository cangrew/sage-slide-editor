// The Connector inspector (C5.6): what it shows for a connector path (C5.1's connector info) and
// the attributes a From/To anchor, Route, Gap or Detach change writes. A default (auto anchor,
// straight route, no gap) is written as removing the attribute. Pure.
import type { CanvasSvgInfo } from '@sage/app-core/inspector-canvas';
import type { ConnectorAttrs } from '../../../shared/commands/diagram.ts';

export const CONNECTOR_ENDS = ['from', 'to'] as const;
export type ConnectorEnd = (typeof CONNECTOR_ENDS)[number];
export const CONNECTOR_ROUTES = ['straight', 'elbow', 'curve'] as const;
export const NAMED_ANCHORS = [
  'auto', 'center', 'top', 'right', 'bottom', 'left', 'top-left', 'top-right', 'bottom-left', 'bottom-right',
] as const;

/** A change: the attributes to write, and whether the connector's d is redrawn with them. */
export interface ConnectorChange { attrs: ConnectorAttrs; reroute: boolean }

export type ConnectorView = NonNullable<CanvasSvgInfo['connector']> & { gap: number };

// canvas.js gapOf's pattern and rule, so the field shows the gap the engine draws.
const DECIMAL = /^\s*(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?\s*$/i;

/** The section's values, or null when the part is not a connector. */
export function connectorView(svg: CanvasSvgInfo): ConnectorView | null {
  if (!svg.connector) return null;
  const v = svg.attrs['data-gap'] ?? '', g = DECIMAL.test(v) ? parseFloat(v) : 0;
  return { ...svg.connector, gap: Number.isFinite(g) && g > 0 ? g : 0 };
}

/** A menu's choices: the fixed ones, plus the current value when it is another (a fractional anchor). */
const withCurrent = (fixed: readonly string[], current: string): string[] =>
  fixed.includes(current) ? [...fixed] : [...fixed, current];

export const anchorChoices = (current: string): string[] => withCurrent(NAMED_ANCHORS, current);
export const routeChoices = (current: string): string[] => withCurrent(CONNECTOR_ROUTES, current);

export const anchorChange = (end: ConnectorEnd, anchor: string): ConnectorChange =>
  ({ attrs: { [`data-${end}-anchor`]: anchor === 'auto' ? null : anchor }, reroute: true });

export const routeChange = (route: string): ConnectorChange =>
  ({ attrs: { 'data-route': route === 'straight' ? null : route }, reroute: true });

/** A gap in the path's units: undefined when it is not a non-negative number. */
export function gapChange(gap: number): ConnectorChange | undefined {
  if (!Number.isFinite(gap) || gap < 0) return undefined;
  return { attrs: { 'data-gap': gap === 0 ? null : gap }, reroute: true };
}

/** An end can be detached while the other stays attached: a connector keeps one end, as dragEnd does. */
export const canDetach = (c: ConnectorView, end: ConnectorEnd): boolean =>
  !!c[end] && !!c[end === 'from' ? 'to' : 'from'];

/** Detaching an end leaves the line where it is drawn: no reroute. */
export const detachChange = (end: ConnectorEnd): ConnectorChange =>
  ({ attrs: { [`data-${end}`]: null, [`data-${end}-anchor`]: null }, reroute: false });

/** Attach (C5.7) is offered on an open plain path: not a connector (data-from or data-to), a head or a closed shape. */
export const canAttach = (svg: CanvasSvgInfo): boolean =>
  svg.kind === 'path' && !svg.connector && !('data-head-of' in svg.attrs) && !/z/i.test(svg.attrs.d ?? '');

/** Reroute: the d redrawn from the connector's attributes as they are. */
export const REROUTE: ConnectorChange = { attrs: {}, reroute: true };
