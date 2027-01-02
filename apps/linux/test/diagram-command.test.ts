// The diagram.connector command: its schema, the handler's reroute branches, and the bridge's
// packing of a route into one setSvgAttrs, or one batch with the heads (one undo step).
import { describe, expect, it } from 'vitest';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { setSvgAttrs } from '../../../packages/core/src/edit-svg.ts';
import { applyPatches, type Patch } from '../../../packages/core/src/patch.ts';
import type { App } from '../src/main/app.ts';
import { CanvasBridge } from '../src/main/canvas/canvas-bridge.ts';
import { CommandRegistry } from '../src/main/commands.ts';
import { installDiagram } from '../src/main/diagram/install.ts';
import type { FilmHost } from '../src/main/films/film-host.ts';
import { commandSchema } from '../src/shared/commands.ts';

const D = 'M 905 500 L 650 420';
const SCENE = `<svg><path id="nl1" d="${D}" data-from="need1" data-to="bugchip"/><path id="h1" data-head-of="nl1" d="M 0 0"/></svg>`;
const NEW_D = 'M 905 500 L 760 500 L 650 420';

/** Applies `op`'s setSvgAttrs leaves in turn, returning the result and the patches that undo it. */
function applyOp(text: string, op: EditOp): { text: string; inverse: Patch[][] } {
  const leaves = op.op === 'batch' ? op.args.ops : [op];
  return leaves.reduce((acc, leaf) => {
    if (leaf.op !== 'setSvgAttrs') throw new Error(`unexpected ${leaf.op}`);
    const e = setSvgAttrs({ path: 's', text: acc.text }, leaf.args.id, leaf.args.attrs);
    return { text: applyPatches(acc.text, e.patches), inverse: [e.inverse, ...acc.inverse] };
  }, { text, inverse: [] as Patch[][] });
}

function fakeApp(route?: (id: string, attrs: unknown) => EditOp | 'off' | null) {
  const applied: EditOp[] = [], errors: (string | null)[] = [];
  const app = {
    commands: new CommandRegistry(),
    editing: { apply: async (op: EditOp) => { applied.push(op); }, onConnect: () => {}, onConvert: () => {} },
    canvas: { overlay: route && { route: async (id: string, attrs: unknown) => route(id, attrs) } },
    store: { set: (key: string, v: string | null) => { if (key === 'error') errors.push(v); } },
  };
  installDiagram(app as unknown as App);
  return { app, applied, errors };
}

describe('diagram.connector', () => {
  it('writes the attrs as they are without a reroute, and applies the routed op with one', async () => {
    const routed: EditOp = { op: 'setSvgAttrs', args: { id: 'nl1', attrs: { 'data-route': 'elbow', d: NEW_D } } };
    const { app, applied } = fakeApp(() => routed);
    await app.commands.dispatch({ type: 'diagram.connector', id: 'nl1', attrs: { 'data-to': null }, reroute: false });
    await app.commands.dispatch({ type: 'diagram.connector', id: 'nl1', attrs: { 'data-route': 'elbow' }, reroute: true });
    expect(applied).toStrictEqual([{ op: 'setSvgAttrs', args: { id: 'nl1', attrs: { 'data-to': null } } }, routed]);
  });

  it.each([
    ['cannot be routed', () => null, /#nl1 cannot be rerouted/],
    ['overlay is off', () => 'off' as const, /Pause the film to reroute #nl1/],
    ['film has no overlay', undefined, /Pause the film to reroute #nl1/],
  ])('shows the error and edits nothing when the %s', async (_, route, message) => {
    const { app, applied, errors } = fakeApp(route);
    await app.commands.dispatch({ type: 'diagram.connector', id: 'nl1', attrs: {}, reroute: true });
    expect(applied).toStrictEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(message);
  });

  it.each([[{ onclick: 'x' }], [{ 'data-gap': -1 }]])('refuses attrs %j', (attrs) => {
    expect(commandSchema.safeParse({ type: 'diagram.connector', id: 'nl1', attrs, reroute: true }).success).toBe(false);
  });
});

describe('CanvasBridge.route', () => {
  const bridge = (reply: unknown) => new CanvasBridge({ call: async () => reply } as unknown as FilmHost);

  it('packs the connector and its heads into one batch whose inverse restores the bytes', async () => {
    const op = await bridge(JSON.stringify({ d: NEW_D, heads: [{ id: 'h1', d: 'M 1 1' }] })).route('nl1', { 'data-route': 'elbow' });
    expect(op).toMatchObject({ op: 'batch', args: { ops: [
      { op: 'setSvgAttrs', args: { id: 'nl1', attrs: { 'data-route': 'elbow', d: NEW_D } } },
      { op: 'setSvgAttrs', args: { id: 'h1', attrs: { d: 'M 1 1' } } },
    ] } });
    const { text, inverse } = applyOp(SCENE, op as EditOp);
    expect(text).toContain(`d="${NEW_D}"`);
    expect(text).toContain('data-route="elbow"');
    expect(inverse.reduce((t, p) => applyPatches(t, p), text)).toBe(SCENE);
  });

  it('is one setSvgAttrs without heads, and null when the page cannot route it', async () => {
    expect(await bridge(JSON.stringify({ d: NEW_D, heads: [] })).route('nl1', { 'data-gap': 4 }))
      .toStrictEqual({ op: 'setSvgAttrs', args: { id: 'nl1', attrs: { 'data-gap': 4, d: NEW_D } } });
    expect(await bridge(null).route('nl1', {})).toBeNull();
    expect(await bridge('off').route('nl1', {})).toBe('off');
  });

  it('puts the page back when routing throws', async () => {
    // a stand-in page: the script runs against one path element and a routeOf that throws
    const attrs = new Map([['data-route', 'elbow']]);
    const path = {
      getAttribute: (n: string) => attrs.get(n) ?? null,
      setAttribute: (n: string, v: string) => { attrs.set(n, v); },
      removeAttribute: (n: string) => { attrs.delete(n); },
    };
    const C = { on: true, el: () => path, wires: { model: () => ({}), routeOf: () => { throw new Error('getBBox'); } } };
    const film = { call: async (body: string, a: Record<string, unknown>) =>
      new Function('window', 'document', 'id', 'attrs', body)({ SageCanvas: C }, { querySelectorAll: () => [] }, a.id, a.attrs) };
    const op = await new CanvasBridge(film as unknown as FilmHost).route('nl1', { 'data-route': 'curve' });
    expect(op).toBeNull();
    expect(attrs.get('data-route')).toBe('elbow');
  });
});
