// Diagram editing: wires the feature into the app (its command handlers). The canvas enters and
// leaves drawings itself; the editing controller asks it to for the Edit menu items. Insert Shape
// in Drawing reads the entered drawing's insert context, takes a fresh id from talk.compose and
// applies the shape template as one insertSvgElement (one undo step), then selects the new part.
import { compose, type ComposeParams } from '@sage/app-core/build-protocol';
import type { EditOp, EditResult } from '@sage/app-core/edit-protocol';
import { shapeTemplate, type ShapeBox, type ShapeKind, type ShapePaint } from '@sage/app-core/svg-shapes';
import type { AppState } from '../../shared/state.ts';
import type { App } from '../app.ts';
import { NOT_EDITABLE_STATUS, PLAYING_STATUS } from '../build/controller.ts';
import type { DiagramInfo } from '../canvas/canvas-bridge.ts';
import type { Store } from '../state/store.ts';

type ComposeKind = Extract<ComposeParams, { intent: 'id' }>['kind'];

export const NO_SCOPE_STATUS = 'Enter a drawing (Edit > Enter Drawing) to insert a shape into it.';
export const STALE_PLACE_STATUS = 'The drawing changed while the shape was drawn; draw it again.';

/** The id kind talk.compose names each shape by. */
const COMPOSE_KINDS: Readonly<Record<ShapeKind, ComposeKind>> = {
  rect: 'box', roundRect: 'box', ellipse: 'ellipse', line: 'arrow', arrow: 'arrow', text: 'text',
};
/** A new shape's size in stage px, and a new text's font size, converted to the drawing's units. */
const SHAPE_PX = { width: 160, height: 100 };
const TEXT_PX = 32;
/** A new shape's stroke in stage px when the neighbour gives no usable width. */
const STROKE_PX = 2;

const round2 = (n: number): number => Math.round(n * 100) / 100;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export interface ShapeInsertDeps {
  store: Store<AppState>;
  editable: () => boolean;
  diagramInfo: () => Promise<DiagramInfo | null>;
  freshId: (root: string, kind: ComposeKind) => Promise<string>;
  apply: (op: EditOp) => Promise<EditResult | undefined>;
  selectInScope: (id: string, scope: string, editText: boolean) => Promise<void>;
}

/** The selected part's paint, which a new shape copies (none for the drawing or a group), with a 2 px stroke by default. */
function neighbourPaint(s: AppState, scale: number): ShapePaint {
  const svg = s.editing.selection?.svg;
  const paint = svg && svg.kind !== 'svg' && svg.kind !== 'g' ? svg.paint : undefined;
  const w = Number.parseFloat(String(paint?.strokeWidth ?? ''));
  return { ...paint, strokeWidth: w > 0 ? paint!.strokeWidth : clamp(round2(STROKE_PX * scale), 0.01, 1000) };
}

/**
 * A shape drawn with the canvas tool inside the entered drawing (C4.7): the drawing's
 * scope, the insert parent and the drawn box in its user units (a line's keeps the drag's
 * direction), as canvas.js placeScope posts them.
 */
export interface PlacedShape {
  scope: string;
  parent: string;
  box: ShapeBox;
}

const isLine = (kind: ShapeKind): boolean => kind === 'line' || kind === 'arrow';

/** The drawn shape belongs to the drawing entered now: its scope, and its parent inside it (the page is untrusted). */
const placedIn = (placed: PlacedShape, info: DiagramInfo): boolean =>
  placed.scope === info.scope && (placed.parent === info.scope || placed.parent.startsWith(`${info.scope}>`));

/** The default-size box at the drawing's centre, or the drawn one; a click (nothing drawn) takes the default size there. */
function shapeBox(kind: ShapeKind, info: DiagramInfo, placed?: PlacedShape): ShapeBox {
  const width = SHAPE_PX.width * info.scale, height = isLine(kind) ? 0 : SHAPE_PX.height * info.scale;
  if (!placed) return { x: info.centre.x - width / 2, y: info.centre.y - height / 2, width, height };
  const b = placed.box, drawn = isLine(kind) ? b.width || b.height : b.width && b.height;
  return drawn ? b : { x: b.x, y: b.y, width, height };
}

/** The insertSvgElement op for `kind` at the centre of the entered drawing, or where it was drawn. */
function insertOp(kind: ShapeKind, info: DiagramInfo, id: string, s: AppState, placed?: PlacedShape): EditOp {
  const box = shapeBox(kind, info, placed);
  const fontSize = clamp(round2(TEXT_PX * info.scale), 1, 1000);
  const t = shapeTemplate(kind, { id, box, paint: neighbourPaint(s, info.scale), made: 'app', ...(kind === 'text' ? { fontSize } : {}) });
  // core's insertSvgElement moves a var() paint to inline style itself
  const attrs = { ...t.attrs, ...t.style };
  return { op: 'insertSvgElement', args: { parent: placed?.parent ?? info.parent, tag: t.tag, attrs, ...(t.text !== undefined ? { text: t.text } : {}) } };
}

/**
 * Insert > Shape in Drawing, or a shape drawn with the tool (`placed`); false (with the reason in
 * the status line) when nothing was inserted.
 */
export async function insertShape(d: ShapeInsertDeps, kind: ShapeKind, placed?: PlacedShape): Promise<boolean> {
  const refuse = (status: string) => { d.store.set('status', status); return false; };
  if (d.store.state.playback.playing) return refuse(PLAYING_STATUS);
  if (!d.editable()) return refuse(NOT_EDITABLE_STATUS);
  const info = await d.diagramInfo();
  if (!info) return refuse(NO_SCOPE_STATUS);
  if (placed && !placedIn(placed, info)) return refuse(STALE_PLACE_STATUS);
  let op: EditOp, id: string;
  try {
    id = await d.freshId(info.scope.split('>')[0]!, COMPOSE_KINDS[kind]);
    op = insertOp(kind, info, id, d.store.state, placed);
  } catch (e) {
    d.store.set('error', `Could not insert the shape: ${(e as Error).message}`);
    return false;
  }
  const result = await d.apply(op);
  if (!result) return false;
  // A failed rebuild reloads nothing, so a select waiting for the reload would fire on a later one.
  if (result.ok) await d.selectInScope(id, info.scope, kind === 'text');
  return true;
}

export function installDiagram(app: Pick<App, 'commands' | 'editing' | 'store' | 'sidecar' | 'canvas'>): void {
  const deps: ShapeInsertDeps = {
    store: app.store,
    editable: () => app.editing.editable,
    diagramInfo: async () => (await app.canvas.overlay?.diagramInfo()) ?? null,
    freshId: async (root, kind) => {
      const client = app.sidecar.current?.client;
      if (!client) throw new Error('the sidecar is not running');
      const id = (await compose(client, { intent: 'id', root, kind })).ids[0];
      return id ?? Promise.reject(new Error('talk.compose returned no id'));
    },
    apply: (op) => app.editing.apply(op),
    selectInScope: (id, scope, editText) => app.editing.selectInScope(id, scope, editText),
  };
  app.commands
    .on('diagram.enterDrawing', () => app.editing.enterDrawing())
    .on('diagram.leaveDrawing', () => app.editing.leaveDrawing())
    .on('diagram.insertShape', async (m) => { await insertShape(deps, m.kind); });
}
