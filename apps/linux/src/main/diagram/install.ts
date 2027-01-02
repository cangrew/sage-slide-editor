// Diagram editing: wires the feature into the app (its command handlers, and the connect tool's
// draws). The canvas enters and leaves drawings itself; the editing controller asks it to for the
// Edit menu items. A drawn connector is composed (talk.compose connect) and applied as one batch.
// The Connector inspector, Attach and arrowheads write their edits through the overlay's answers.
// A free arrow converts (talk.compose arrowToConnector) from a dropped end, the menu or the context menu.
import { compose, type ComposeParams, type ComposeResult } from '@sage/app-core/build-protocol';
import type { EditArgs, EditOp, EditResult } from '@sage/app-core/edit-protocol';
import { selectedBeat, type AppState } from '../../shared/state.ts';
import type { App } from '../app.ts';
import { NO_BEAT_STATUS, NOT_EDITABLE_STATUS, PLAYING_STATUS } from '../build/controller.ts';
import type { ConvertDrop, ConvertPlan, HeadInsert } from '../canvas/canvas-bridge.ts';
import type { ConnectMessage } from '../canvas/editing-controller.ts';
import { registerContextItems } from '../build/context-menu.ts';
import { convertContextItems, isArrowSelected } from './menu.ts';
import type { CommandOf } from '../../shared/commands.ts';
import { canHead } from '../../shared/commands/diagram.ts';
import type { Store } from '../state/store.ts';

type DiagramApp = Pick<App, 'commands' | 'editing' | 'store' | 'sidecar' | 'canvas'>;

export interface ConnectDeps {
  store: Store<AppState>;
  /** The canvas takes edits now (an editable talk, paused, not suspended). */
  editable: () => boolean;
  /** talk.compose connect or arrowToConnector on the open talk's sidecar (throws when it refuses). */
  compose: (p: Extract<ComposeParams, { intent: 'connect' | 'arrowToConnector' }>) => Promise<ComposeResult>;
  saveText: () => Promise<void>;
  /** Selects the new path once the canvas reloads; returns its cancel. */
  selectAfterReload: (id: string, text: boolean) => () => void;
  apply: (op: EditOp) => Promise<EditResult | undefined>;
}

/** A connector the tool drew: composed at the selected hold's beat, one undo step, its path selected. */
export async function connectDrawn(d: ConnectDeps, m: ConnectMessage): Promise<boolean> {
  const refuse = (key: 'status' | 'error', text: string) => { d.store.set(key, text); return false; };
  if (d.store.state.playback.playing) return refuse('status', PLAYING_STATUS);
  if (!d.editable()) return refuse('status', NOT_EDITABLE_STATUS);
  await d.saveText();
  const beat = selectedBeat(d.store.state);
  if (!beat) return refuse('status', NO_BEAT_STATUS);
  const { type: _, ...drawn } = m;
  return applyComposed(d, 'draw a connector', { intent: 'connect', beat, ...drawn });
}

/** Composes a connector and applies it as one undo step with its path selected; false after saying why not. */
async function applyComposed(d: ConnectDeps, what: string, p: Parameters<ConnectDeps['compose']>[0]): Promise<boolean> {
  let r: ComposeResult;
  try {
    r = await d.compose(p);
    if (!r.op || r.ids[0] === undefined) throw new Error('talk.compose returned no connector');
  } catch (e) {
    d.store.set('error', `Could not ${what}: ${(e as Error).message}`);
    return false;
  }
  if (!d.editable()) return false; // play or a suspended overlay during the compose keeps the edit out
  const cancel = d.selectAfterReload(r.ids[0]!, false);
  if (await d.apply(r.op)) return true;
  cancel(); // the reload that drops the failed edit restores the previous selection
  return false;
}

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
async function connector(app: DiagramApp, m: CommandOf<'diagram.connector'>): Promise<void> {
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
async function attach(app: DiagramApp, m: CommandOf<'diagram.attach'>): Promise<void> {
  const overlay = app.canvas.overlay;
  if (!overlay) { app.store.set('error', `Pause the film to attach #${m.id}.`); return; }
  const op = attachEdit(m.id, await overlay.attachGuess(m.id));
  if (op) await app.editing.apply(op);
  else app.store.set('error', `Neither end of ${m.id} is over an object with an id, or its d is not one straight line.`);
}

/** An arrowhead on or off at one end of a connector. */
async function head(app: DiagramApp, m: CommandOf<'diagram.head'>): Promise<void> {
  const overlay = app.canvas.overlay;
  if (!overlay) { app.store.set('error', `Pause the film to change the heads of #${m.id}.`); return; }
  if (!canHead(m.id)) { app.store.set('error', `Give the connector ${m.id} an id first: its heads name it by id.`); return; }
  const key = await overlay.headKey(m.id, m.end);
  if (m.on && key) { app.store.set('error', `#${m.id} already has a head at its ${m.end} end.`); return; }
  const op = m.on ? headOnEdit(await overlay.headInsert(m.id, m.end)) : headOffEdit(key);
  if (op) await app.editing.apply(op);
  else app.store.set('error', m.on ? `#${m.id} cannot take a head: its d is not a drawn route.` : `#${m.id} has no head at its ${m.end} end.`);
}

export interface ConvertDeps extends ConnectDeps {
  /** The overlay's plan for the arrow (canvas-bridge convertPlan), or why it has none. */
  convertPlan: (id: string, drop?: ConvertDrop) => Promise<ConvertPlan | string>;
}

/** Converts the selected free arrow #id into a connector, one undo step that keeps its id and builds. */
export async function convertArrow(d: ConvertDeps, id: string, drop?: ConvertDrop): Promise<boolean> {
  const refuse = (key: 'status' | 'error', text: string) => { d.store.set(key, text); return false; };
  const s = d.store.state;
  if (s.editing.selection?.id !== id || !isArrowSelected(s)) return refuse('status', 'Select a free arrow to convert it to a connector.');
  if (s.playback.playing) return refuse('status', PLAYING_STATUS);
  if (!d.editable()) return refuse('status', NOT_EDITABLE_STATUS);
  await d.saveText();
  const plan = await d.convertPlan(id, drop);
  if (typeof plan === 'string') return refuse('error', `#${id} cannot become a connector: ${plan}.`);
  return applyComposed(d, `convert #${id}`, { intent: 'arrowToConnector', id, ...plan });
}

/** Installs the feature; returns the removal of its context menu items (tests call it). */
export function installDiagram(app: DiagramApp): () => void {
  const client = () => {
    const c = app.sidecar.current?.client;
    if (!c) throw new Error('the sidecar is not running');
    return c;
  };
  const deps: ConvertDeps = {
    store: app.store,
    editable: () => app.editing.editable,
    compose: async (p) => compose(client(), p),
    saveText: () => app.editing.saveCanvasText(),
    selectAfterReload: (id, text) => app.editing.selectAfterReload(id, text),
    apply: (op) => app.editing.apply(op),
    convertPlan: async (id, drop) => (await app.canvas.overlay?.convertPlan(id, drop)) ?? 'the canvas is not showing',
  };
  app.editing.onConnect((m) => { void connectDrawn(deps, m); });
  app.editing.onConvert((m) => { void convertArrow(deps, m.id, { end: m.end === 'tail' ? 'from' : 'to', target: m.target, anchor: m.anchor }); });
  app.commands
    .on('diagram.enterDrawing', () => app.editing.enterDrawing())
    .on('diagram.leaveDrawing', () => app.editing.leaveDrawing())
    .on('diagram.editPoints', (c) => app.editing.editPoints(c.done !== true))
    .on('diagram.connector', (m) => connector(app, m))
    .on('diagram.attach', (m) => attach(app, m))
    .on('diagram.head', (m) => head(app, m))
    .on('diagram.convertArrow', async (m) => { await convertArrow(deps, m.id); });
  return registerContextItems(convertContextItems);
}
