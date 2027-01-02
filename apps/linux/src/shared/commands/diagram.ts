// Drawings and connectors: this feature's commands (validated by the main process before they run).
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

export const diagramCommands = [
  // reroute: the connector's d (and its heads') is redrawn for the new attributes in the same edit
  cmd('diagram.connector', { id, attrs: connectorAttrsSchema, reroute: z.boolean() }),
  // attach a plain path where it is drawn; an arrowhead on or off at one end of a connector
  cmd('diagram.attach', { id }),
  cmd('diagram.head', { id, end: z.enum(['from', 'to']), on: z.boolean() }),
] as const;
