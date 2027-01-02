// Diagram editing: entering and leaving an SVG drawing in the canvas, and connectors. This feature's
// commands (validated by the main process before they run). No bare accelerator: plain Return and
// Escape stay with text fields and the canvas's own keys.
import { z } from 'zod';
import { cmd, id } from './common.ts';

// core's setSvgAttrs checks each value again (an id, a plain word, a unitless number); null removes.
const value = z.union([z.string().min(1).max(128), z.number().finite().min(0), z.null()]).optional();

/** The connector attributes the inspector writes. */
export const connectorAttrsSchema = z.strictObject({
  'data-from': value, 'data-to': value, 'data-from-anchor': value, 'data-to-anchor': value, 'data-route': value, 'data-gap': value,
});
export type ConnectorAttrs = z.infer<typeof connectorAttrsSchema>;

/** Heads name their connector by id (data-head-of), so a connector known only by its address takes none. */
export const canHead = (key: string): boolean => /^[A-Za-z_][\w-]*$/.test(key);

/** The part kinds whose points Edit Points (node mode) edits. */
export const POINT_KINDS: ReadonlySet<string> = new Set(['path', 'polyline', 'polygon']);

export const diagramCommands = [
  cmd('diagram.enterDrawing'),
  cmd('diagram.leaveDrawing'),
  /** Enters node mode on the selected path, polyline or polygon; done leaves it. */
  cmd('diagram.editPoints', { done: z.literal(true).optional() }),
  // reroute: the connector's d (and its heads') is redrawn for the new attributes in the same edit
  cmd('diagram.connector', { id, attrs: connectorAttrsSchema, reroute: z.boolean() }),
  // attach a plain path where it is drawn; an arrowhead on or off at one end of a connector
  cmd('diagram.attach', { id }),
  cmd('diagram.head', { id, end: z.enum(['from', 'to']), on: z.boolean() }),
  // a free arrow (x-arrow) becomes a connector attached to the objects under its ends
  cmd('diagram.convertArrow', { id }),
] as const;
