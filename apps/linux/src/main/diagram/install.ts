// Diagram editing: wires the feature into the app (its command handlers, and the connect tool's
// draws). The canvas enters and leaves drawings itself; the editing controller asks it to for the
// Edit menu items. A drawn connector is composed (talk.compose connect) and applied as one batch.
import { compose, type ComposeParams, type ComposeResult } from '@sage/app-core/build-protocol';
import type { EditOp, EditResult } from '@sage/app-core/edit-protocol';
import { selectedBeat, type AppState } from '../../shared/state.ts';
import type { App } from '../app.ts';
import { NO_BEAT_STATUS, NOT_EDITABLE_STATUS } from '../build/controller.ts';
import type { ConnectMessage } from '../canvas/editing-controller.ts';
import type { Store } from '../state/store.ts';

export interface ConnectDeps {
  store: Store<AppState>;
  /** The canvas takes edits now (an editable talk, paused, not suspended). */
  editable: () => boolean;
  /** talk.compose connect on the open talk's sidecar (throws when it refuses). */
  compose: (p: Extract<ComposeParams, { intent: 'connect' }>) => Promise<ComposeResult>;
  saveText: () => Promise<void>;
  /** Selects the new path inside `scope` (the wire layer) once the canvas reloads; returns its cancel. */
  selectAfterReload: (id: string, text: boolean, ids: undefined, scope: string) => () => void;
  apply: (op: EditOp) => Promise<EditResult | undefined>;
}

/** The svg the composed path goes into (the <root>-x-wires layer), read from the batch. */
function layerOf(r: ComposeResult, id: string): string | undefined {
  const step = r.op?.args.ops.find((o) => o.op === 'insertSvgElement' && o.args.attrs?.id === id);
  return step?.op === 'insertSvgElement' ? step.args.parent : undefined;
}

/** A connector the tool drew: composed at the selected hold's beat, one undo step, its path selected in the layer. */
export async function connectDrawn(d: ConnectDeps, m: ConnectMessage): Promise<boolean> {
  const refuse = (key: 'status' | 'error', text: string) => { d.store.set(key, text); return false; };
  if (!d.editable()) return refuse('status', NOT_EDITABLE_STATUS);
  await d.saveText();
  const beat = selectedBeat(d.store.state);
  if (!beat) return refuse('status', NO_BEAT_STATUS);
  const { type: _, ...drawn } = m;
  let r: ComposeResult, layer: string | undefined;
  try {
    r = await d.compose({ intent: 'connect', beat, ...drawn });
    layer = r.ids[0] === undefined ? undefined : layerOf(r, r.ids[0]);
    if (!r.op || !layer) throw new Error('talk.compose returned no connector');
  } catch (e) {
    return refuse('error', `Could not draw a connector: ${(e as Error).message}`);
  }
  if (!d.editable()) return false; // play or a suspended overlay during the compose keeps the edit out
  const cancel = d.selectAfterReload(r.ids[0]!, false, undefined, layer);
  if (await d.apply(r.op)) return true;
  cancel(); // the reload that drops the failed edit restores the previous selection
  return false;
}

export function installDiagram(app: Pick<App, 'commands' | 'editing' | 'store' | 'sidecar'>): void {
  const client = () => {
    const c = app.sidecar.current?.client;
    if (!c) throw new Error('the sidecar is not running');
    return c;
  };
  const deps: ConnectDeps = {
    store: app.store,
    editable: () => app.editing.editable,
    compose: async (p) => compose(client(), p),
    saveText: () => app.editing.saveCanvasText(),
    selectAfterReload: (id, text, ids, scope) => app.editing.selectAfterReload(id, text, ids, scope),
    apply: (op) => app.editing.apply(op),
  };
  app.editing.onConnect((m) => { void connectDrawn(deps, m); });
  app.commands
    .on('diagram.enterDrawing', () => app.editing.enterDrawing())
    .on('diagram.leaveDrawing', () => app.editing.leaveDrawing());
}
