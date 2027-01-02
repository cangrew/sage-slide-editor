// Drawings and connectors: wires the feature's command handlers into the app.
import type { EditArgs } from '@sage/app-core/edit-protocol';
import type { App } from '../app.ts';
import type { HeadInsert } from '../canvas/canvas-bridge.ts';
import type { CommandOf } from '../../shared/commands.ts';
import { canHead } from '../../shared/commands/diagram.ts';

type Op<K extends 'setSvgAttrs' | 'insertSvgElement' | 'deleteSvgParts'> = { op: K; args: EditArgs<K> };

/** Attach: one setSvgAttrs on the line's id or address (the edit gives an address an id), d untouched; null without a guess. */
export const attachEdit = (key: string, guess: Record<string, string> | null): Op<'setSvgAttrs'> | null =>
  guess ? { op: 'setSvgAttrs', args: { id: key, attrs: guess } } : null;

/** Head on: one insertSvgElement of the head path, which carries its id. */
export const headOnEdit = (h: HeadInsert | null): Op<'insertSvgElement'> | null =>
  h ? { op: 'insertSvgElement', args: { parent: h.parent, tag: 'path', attrs: h.attrs } } : null;

/** Head off: one deleteSvgParts of the head's id or address. */
export const headOffEdit = (key: string | null): Op<'deleteSvgParts'> | null => (key ? { op: 'deleteSvgParts', args: { keys: [key] } } : null);

/** A Connector inspector change: written as it is, or with the connector rerouted for it in one edit. */
async function connector(app: App, m: CommandOf<'diagram.connector'>): Promise<void> {
  const attrs = Object.fromEntries(Object.entries(m.attrs).filter(([, v]) => v !== undefined)) as Record<string, string | number | null>;
  if (!m.reroute) {
    await app.editing.apply({ op: 'setSvgAttrs', args: { id: m.id, attrs } });
    return;
  }
  // The renderer does not read the command's result, so a refusal is shown as the app's error.
  const overlay = app.canvas.overlay, op = overlay ? await overlay.route(m.id, attrs) : 'off';
  if (op === 'off') app.store.set('error', `Pause the film to reroute #${m.id}.`);
  else if (!op) app.store.set('error', `#${m.id} cannot be rerouted: an end's element is missing or hidden, or its route is not straight, elbow or curve.`);
  else await app.editing.apply(op);
}

/** Attach a plain line to the objects under its ends, where it is drawn. */
async function attach(app: App, m: CommandOf<'diagram.attach'>): Promise<void> {
  const overlay = app.canvas.overlay;
  if (!overlay) { app.store.set('error', `Pause the film to attach #${m.id}.`); return; }
  const op = attachEdit(m.id, await overlay.attachGuess(m.id));
  if (op) await app.editing.apply(op);
  else app.store.set('error', `Neither end of ${m.id} is over an object with an id, or its d is not one straight line.`);
}

/** An arrowhead on or off at one end of a connector. */
async function head(app: App, m: CommandOf<'diagram.head'>): Promise<void> {
  const overlay = app.canvas.overlay;
  if (!overlay) { app.store.set('error', `Pause the film to change the heads of #${m.id}.`); return; }
  if (!canHead(m.id)) { app.store.set('error', `Give the connector ${m.id} an id first: its heads name it by id.`); return; }
  const key = await overlay.headKey(m.id, m.end);
  if (m.on && key) { app.store.set('error', `#${m.id} already has a head at its ${m.end} end.`); return; }
  const op = m.on ? headOnEdit(await overlay.headInsert(m.id, m.end)) : headOffEdit(key);
  if (op) await app.editing.apply(op);
  else app.store.set('error', m.on ? `#${m.id} cannot take a head: its d is not a drawn route.` : `#${m.id} has no head at its ${m.end} end.`);
}

export function installDiagram(app: App): void {
  app.commands.on('diagram.connector', (m) => connector(app, m));
  app.commands.on('diagram.attach', (m) => attach(app, m));
  app.commands.on('diagram.head', (m) => head(app, m));
}
