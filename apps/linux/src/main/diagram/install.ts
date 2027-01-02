// Drawings and connectors: wires the feature's command handlers into the app.
import type { App } from '../app.ts';
import type { CommandOf } from '../../shared/commands.ts';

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

export function installDiagram(app: App): void {
  app.commands.on('diagram.connector', (m) => connector(app, m));
}
