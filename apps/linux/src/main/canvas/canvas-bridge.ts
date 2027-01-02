// The overlay's API, called in the canvas film (CanvasEditing.swift). Every call is guarded:
// before canvas.js is injected, or while the film plays, they do nothing and report so.
import { composeParamsSchema, type ComposeParams } from '@sage/app-core/build-protocol';
import type { EditOp } from '@sage/app-core/edit-protocol';
import {
  canvasCommand, canvasCommandValue, canvasMessageEditOp, isCanvasMemberIds, MAX_CANVAS_ITEMS, parseCanvasMessage, parseCanvasStack,
  type CanvasFormat, type CanvasMessage, type CanvasObject, type CanvasStackEntry, type CanvasToolKind,
} from '@sage/app-core/inspector-canvas';
import type { SelectionItem } from '../../shared/state.ts';
import type { LoweredCall } from '@sage/app-core/preset-protocol';
import type { FilmHost } from '../films/film-host.ts';
import { CANVAS_OPTIONS } from './canvas-script.ts';

/** A head path for insertSvgElement: its svg or g parent (an id or address) and its attributes. */
export interface HeadInsert { parent: string; attrs: Record<string, string> }
/** A free arrow's end dropped on #target at anchor (the canvas convert message, end as from or to). */
export interface ConvertDrop { end: 'from' | 'to'; target: string; anchor: string }
/** What talk.compose arrowToConnector takes beside the arrow's id: attached ends, anchors, d and heads. */
export type ConvertPlan = Omit<Extract<ComposeParams, { intent: 'arrowToConnector' }>, 'intent' | 'id' | 'made'>;

// The dropped end attaches to its target; without a drop, each end to the object under it (attachGuess's
// hit test and 4-place anchors). An attached end sits on its anchor, a free one where it is drawn.
const CONVERT_PLAN_JS = `
const C = window.SageCanvas, el = C && C.on && C.el(id), ends = el && C.isArrow(el) && C.arrowEnds(el);
if (!ends) return null;
const r = (v, k) => Math.round(v * k) / k;
const at = (end) => {
  const t = drop ? (drop.end === end ? document.getElementById(drop.target) : null) : C.objectAt(el, ends[end]);
  return t && { id: t.id, el: t, anchor: drop ? drop.anchor : C.anchorAt(t, ends[end], 0.5, (v) => r(v, 1e4)) };
};
// both ends over one object would join it to itself, so only the to end attaches then
const f = at('from'), t = at('to'), a = { from: f && t && f.id === t.id ? null : f, to: t }, head = el.dataset.head;
const [p, q] = ['from', 'to'].map((end) => (a[end] ? C.wires.anchorPoint(a[end].el, a[end].anchor) : ends[end]));
const plan = { anchors: {}, d: 'M ' + [p.x, p.y].map((v) => r(v, 100)).join(' ') + ' L ' + [q.x, q.y].map((v) => r(v, 100)).join(' '),
  heads: head === 'both' ? ['from', 'to'] : head === 'none' ? [] : ['to'] };
for (const end of ['from', 'to']) if (a[end]) { plan[end] = a[end].id; plan.anchors[end] = a[end].anchor; }
return JSON.stringify(plan);`;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStrings = (v: unknown): boolean => isRecord(v) && Object.values(v).every((x) => typeof x === 'string');

const objectOf = (v: unknown): CanvasObject | null => {
  if (typeof v !== 'object' || v === null) return null;
  const m = parseCanvasMessage({ kind: 'canvas', ...v });
  return m?.type === 'select' ? (m.object ?? null) : null;
};

const parsed = (json: unknown): unknown => {
  if (typeof json !== 'string') return null;
  try { return JSON.parse(json); } catch { return null; }
};

const objectFrom = (json: unknown): CanvasObject | null => objectOf(parsed(json));

// The page runs talk JS, so its items are checked like its selection messages: every member an
// object, at most MAX_CANVAS_ITEMS distinct element ids, no addresses; else the whole result is dropped.
const itemsFrom = (json: unknown): SelectionItem[] | null => {
  const list = parsed(json);
  if (!Array.isArray(list) || list.length > MAX_CANVAS_ITEMS) return null;
  const items = list.map(objectOf);
  return items.every((i) => i !== null) && isCanvasMemberIds(items.map((i) => i.id)) ? items : null;
};

/** Every selected member's info, as a JSON string (the page's items() only has boxes). */
const ITEMS_JS = 'JSON.stringify(SageCanvas.items().map((i) => SageCanvas.info(i.id)))';

/** What selectMany left selected: the primary's object and every member's. */
export interface CanvasSelection {
  object: CanvasObject | null;
  items: SelectionItem[];
}

/** The page's primary and members, as [primary info JSON, items JSON]. */
const SELECTION_JS = `const id = SageCanvas.selection();
      return [id ? JSON.stringify(SageCanvas.info(id)) : null, ${ITEMS_JS}];`;

const selectionFrom = (r: unknown): CanvasSelection | null => {
  const items = Array.isArray(r) ? itemsFrom(r[1]) : null;
  return items && Array.isArray(r) ? { object: objectFrom(r[0]), items } : null;
};

/** A select's object and the drawing scope it reports (null outside one). */
export interface CanvasPick { object: CanvasObject | null; scope: string | null }

const pickFrom = (json: unknown): CanvasPick | null => {
  const v = parsed(json);
  if (typeof v !== 'object' || v === null) return null;
  const m = parseCanvasMessage({ kind: 'canvas', ...v });
  return m?.type === 'select' ? { object: m.object ?? null, scope: m.scope ?? null } : null;
};

export class CanvasBridge {
  constructor(private readonly film: FilmHost) {}

  /** Injects canvas.js (once per page load), enables it and restores `select` (in `scope`) silently. */
  async enable(src: string, select: string | null, scope: string | null = null): Promise<CanvasPick | null> {
    const body = `
      if (!window.SageCanvas) { (0, eval)(src); }
      if (!window.SageCanvas) return null;
      SageCanvas.enable(opts);
      if (id && scope) SageCanvas.enterDiagram(scope);
      const m = id ? SageCanvas.select(id, { silent: true }) : null;
      return m && m.id ? JSON.stringify(m) : null;`;
    return pickFrom(await this.safe(body, { src, id: select, scope, opts: CANVAS_OPTIONS }));
  }

  disable(): void {
    void this.safe('if (window.SageCanvas) SageCanvas.disable(); return null;');
  }

  async select(id: string | null, silent = false): Promise<CanvasObject | null> {
    return (await this.pick(id, silent))?.object ?? null;
  }

  /** Like select, with the scope the canvas is left in (also when the id did not resolve). */
  async pick(id: string | null, silent = false): Promise<CanvasPick | null> {
    const body = 'if (!window.SageCanvas) return null; const m = SageCanvas.select(id, { silent }); return m ? JSON.stringify(m) : null;';
    return pickFrom(await this.safe(body, { id, silent }));
  }

  /** Selects the objects (ids or addresses; the first is the primary); null when the overlay is off. */
  async selectMany(ids: readonly string[], silent = false): Promise<CanvasSelection | null> {
    const body = `if (!window.SageCanvas || !SageCanvas.on || !SageCanvas.selectMany([...ids], { silent })) return null; ${SELECTION_JS}`;
    return selectionFrom(await this.safe(body, { ids, silent }));
  }

  /** What the page has selected now (its primary and every member); null when the overlay is off. */
  async selected(): Promise<CanvasSelection | null> {
    return selectionFrom(await this.safe(`if (!window.SageCanvas || !SageCanvas.on) return null; ${SELECTION_JS}`));
  }

  /** The selected objects (the set, else the one selection); empty when the overlay is off or the page's answer is bad. */
  async items(): Promise<SelectionItem[]> {
    return itemsFrom(await this.safe(`return window.SageCanvas && SageCanvas.on ? ${ITEMS_JS} : null;`)) ?? [];
  }

  /** Selects every object the canvas shows (it posts the selection); false when it did not, as before the page has selectAll (D1.3). */
  async selectAll(): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.on && SageCanvas.selectAll && SageCanvas.selectAll());')) === true;
  }

  async adopt(key: string, id: string): Promise<void> {
    await this.safe('return !!(window.SageCanvas && SageCanvas.adopt(key, id));', { key, id });
  }

  /** Offers a key to the overlay; false when it did not handle it. */
  async key(name: string, shift = false): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.on && SageCanvas.key(name, { shift }));', { name, shift })) === true;
  }

  /** Enters the selected drawing (or descends into the selected g) at its first part; true when it did. */
  async enterDrawing(): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.on && SageCanvas.opts.diagram && SageCanvas.descend());')) === true;
  }

  /** Leaves the entered drawing, selecting it when a part of it was selected. */
  async leaveDrawing(): Promise<void> {
    await this.safe('if (window.SageCanvas && SageCanvas.on) SageCanvas.leaveDiagram(); return null;');
  }

  /** 'inline' (applied to the selected range), 'element' (posted as a style message) or null. */
  async format(f: CanvasFormat): Promise<string | null> {
    const r = await this.safe('return window.SageCanvas && SageCanvas.on ? SageCanvas.format(cmd, value) : null;',
      { cmd: canvasCommand(f), value: canvasCommandValue(f) ?? null });
    return typeof r === 'string' ? r : null;
  }

  /** Ends in-place text editing and returns its change, unposted (null when nothing changed). */
  async takeText(): Promise<CanvasMessage | undefined> {
    const r = await this.safe('if (!window.SageCanvas || !SageCanvas.on) return null; const m = SageCanvas.takeText(); return m ? JSON.stringify(m) : null;');
    if (typeof r !== 'string') return undefined;
    try { return parseCanvasMessage({ kind: 'canvas', ...(JSON.parse(r) as object) }); } catch { return undefined; }
  }

  /** The id of the scene the canvas shows (where an insert goes), or null. */
  async activeRoot(): Promise<string | null> {
    const r = await this.safe('return window.SageCanvas && SageCanvas.on ? SageCanvas.activeRoot() : null;');
    return typeof r === 'string' ? r : null;
  }

  /** The element siblings of `id` with their z-index and position (for restacking), or null. */
  async stack(id: string): Promise<CanvasStackEntry[] | null> {
    const r = await this.safe('return window.SageCanvas && SageCanvas.on ? JSON.stringify(SageCanvas.stack(id)) : null;', { id });
    if (typeof r !== 'string') return null;
    try { return parseCanvasStack(JSON.parse(r)) ?? null; } catch { return null; }
  }

  /** Enters (on) or leaves node mode on the selected part; true when node mode is on after an enter. */
  async editPoints(on: boolean): Promise<boolean> {
    return (await this.safe('if (!window.SageCanvas || !SageCanvas.on) return false; if (!on) { SageCanvas.exitNodes(); return true; } return SageCanvas.enterNodes();', { on })) === true;
  }

  /** Arms a draw-to-place kind on the overlay (null disarms); false when the overlay is off. */
  async setTool(kind: CanvasToolKind | null): Promise<boolean> {
    return (await this.safe('if (!window.SageCanvas || !SageCanvas.on) return false; SageCanvas.setTool(kind); return true;', { kind })) === true;
  }

  /**
   * The edit that writes `attrs` (null removes) on connector `id` with its d, and its heads' d,
   * redrawn for them (one batch, so one undo); 'off' while the overlay is off, null when it
   * cannot be routed. The page is put back as it was: the rebuild redraws it.
   */
  async route(id: string, attrs: Record<string, string | number | null>): Promise<EditOp | 'off' | null> {
    const body = `
      const C = window.SageCanvas;
      if (!C || !C.on) return 'off';
      const path = C.el(id);
      if (!path || !C.wires.model(path)) return null;
      const put = (el, a) => { for (const [n, v] of Object.entries(a)) v === null ? el.removeAttribute(n) : el.setAttribute(n, String(v)); };
      const old = Object.fromEntries(Object.keys(attrs).map((n) => [n, path.getAttribute(n)]));
      const heads = [...document.querySelectorAll('path[data-head-of]')].map((h) => [h, { d: h.getAttribute('d') }]);
      let d, moved;
      try { put(path, attrs); d = C.wires.routeOf(path); moved = d ? C.followHeads(path, d) : []; }
      finally { put(path, old); heads.forEach(([h, a]) => put(h, a)); }
      return d ? JSON.stringify({ d, heads: moved }) : null;`;
    const r = await this.safe(body, { id, attrs });
    if (r === 'off') return 'off';
    if (typeof r !== 'string') return null;
    try {
      // checked as a wire message, since the page runs talk JS (end only names a dragged end; the edit does not use it)
      const { d, heads } = JSON.parse(r) as { d: unknown; heads: unknown };
      const m = parseCanvasMessage({ kind: 'canvas', type: 'wire', id, end: 'to', attrs: { ...attrs, d }, heads });
      return (m && canvasMessageEditOp(m)) ?? null;
    } catch { return null; }
  }

  /** How free arrow `id` becomes a connector (a dropped end, or each end on the object under it), or why not. */
  async convertPlan(id: string, drop?: ConvertDrop): Promise<ConvertPlan | string> {
    const r = await this.safe(CONVERT_PLAN_JS, { id, drop: drop ?? null });
    if (typeof r !== 'string') return 'the canvas cannot read it as a free arrow';
    try {
      const raw = JSON.parse(r) as Record<string, unknown>;
      if (raw.from === undefined && raw.to === undefined) return 'neither end is over an object with an id';
      // checked as talk.compose would check it, since the page runs talk JS
      const p = composeParamsSchema.safeParse({ intent: 'arrowToConnector', id, ...raw });
      if (!p.success || p.data.intent !== 'arrowToConnector') return `its plan is not valid (${p.error?.issues[0]?.message ?? 'not a convert'})`;
      const { intent: _, id: _id, made: _made, ...plan } = p.data;
      return plan;
    } catch { return 'the canvas answered with bad JSON'; }
  }

  /** The connector attributes that attach plain path `id` where it is drawn (canvas.js attachGuess), or null. */
  attachGuess(id: string): Promise<Record<string, string> | null> {
    return this.ask('attachGuess(id)', { id }, (v): v is Record<string, string> => isStrings(v));
  }

  /** A new head for connector `id`'s end ({parent, attrs} for insertSvgElement), or null. */
  headInsert(id: string, end: 'from' | 'to'): Promise<HeadInsert | null> {
    return this.ask('headInsert(id, end)', { id, end }, (v): v is HeadInsert => isRecord(v) && typeof v.parent === 'string' && isStrings(v.attrs));
  }

  /** The id or address of connector `id`'s head at end, or null when it has none. */
  headKey(id: string, end: 'from' | 'to'): Promise<string | null> {
    return this.ask('headKey(id, end)', { id, end }, (v): v is string => typeof v === 'string');
  }

  /** SageCanvas.<call>'s answer when it has the checked shape (the page runs talk JS), else null. */
  private async ask<T>(call: string, args: Record<string, unknown>, ok: (v: unknown) => v is T): Promise<T | null> {
    const r = await this.safe(`return window.SageCanvas && SageCanvas.on ? JSON.stringify(SageCanvas.${call}) : null;`, args);
    try { const v: unknown = typeof r === 'string' ? JSON.parse(r) : null; return ok(v) ? v : null; } catch { return null; }
  }

  /** The layers snapshot at `times` (D6.1), parsed but unchecked: main validates it. Null when the page cannot probe. */
  async layers(times: readonly number[]): Promise<unknown> {
    const body = 'if (!window.SageCanvas || !SageCanvas.layers) return null; const r = SageCanvas.layers([...times]); return r ? JSON.stringify(r) : null;';
    return parsed(await this.safe(body, { times }));
  }

  /** Puts the caret into `id`'s text ('all' of it selected, or at the 'end'); false when refused. */
  async beginText(id: string, at: 'all' | 'end' = 'all'): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.on && SageCanvas.beginText(id, at));', { id, at })) === true;
  }

  /** canvas.js planGroup(ids): a live-DOM trial, the page's answer as it came (main checks it), or null. */
  async planGroup(ids: readonly string[]): Promise<unknown> {
    return parsed(await this.safe('return window.SageCanvas && SageCanvas.on ? JSON.stringify(SageCanvas.planGroup([...ids])) : null;', { ids }));
  }

  /** canvas.js planUngroup(id), unchecked like planGroup's. */
  async planUngroup(id: string): Promise<unknown> {
    return parsed(await this.safe('return window.SageCanvas && SageCanvas.on ? JSON.stringify(SageCanvas.planUngroup(id)) : null;', { id }));
  }

  /** Plays lowered anim calls on the element `key` names, without touching the film; true when started. */
  async preview(key: string, calls: readonly LoweredCall[], loop = false): Promise<boolean> {
    const body = 'return !!(window.SageCanvas && SageCanvas.on && SageCanvas.preview(key, calls, { loop }));';
    return (await this.safe(body, { key, calls, loop })) === true;
  }

  /** Ends a running preview; true when one was running. */
  async stopPreview(): Promise<boolean> {
    return (await this.safe('return !!(window.SageCanvas && SageCanvas.stopPreview && SageCanvas.stopPreview());')) === true;
  }

  private async safe(body: string, args: Record<string, unknown> = {}): Promise<unknown> {
    try { return await this.film.call(body, args); } catch { return null; }
  }
}
