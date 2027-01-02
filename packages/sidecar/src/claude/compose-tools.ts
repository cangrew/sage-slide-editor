// compose-tools.ts: talk_compose (F5.11, F5.13, F5.14) runs the GUI's compose in process for the intents Claude may
// use, with made 'claude', then applies the op through talk.edit as Claude. An image comes from the
// talk's assets/, or is copied in from the talk or a materials folder through the checked assets.add.
// A connect takes points and head, turned into the connector tool's d and heads; an arrowToConnector
// takes them from the free arrow it converts.
import fs from 'node:fs';
import path from 'node:path';
import { imageSize } from '@sage/core';
import { z } from 'zod';
import { composeAt, CONNECT_ROUTES, freeArrowAt } from '../build/compose.ts';
import { ASSET_MAX_BYTES, buildParamCheckers, RpcError, type ComposeDeleteResult, type ComposeIntent, type EditParams } from '../protocol.ts';
import { editReport } from './element-tools.ts';
import { absFrom, within } from './paths.ts';
import { text, type TalkTool, type ToolContext } from './tools.ts';

/** Deny by default: the compose intents Claude may run (not 'id', which writes nothing). */
export const CLAUDE_COMPOSE_INTENTS: ReadonlySet<string> = new Set(['insert', 'delete', 'duplicate', 'connect', 'arrowToConnector']);
const MAX_REFS = 10;

type Args = Record<string, unknown>;
const point = z.object({ x: z.number(), y: z.number() });

/** `path` resolved through every symlink, refused unless it is a regular file inside one of the `roots` that still exist. */
function realInside(p: string, roots: readonly string[], what: string): string {
  let real: string;
  try { real = fs.realpathSync(p); } catch { throw new Error(`${what}: no file ${p}`); }
  const reals = roots.flatMap((r) => { try { return [fs.realpathSync(r)]; } catch { return []; } });
  if (!reals.some((r) => within(real, r))) throw new Error(`${what}: ${p} is outside the talk and its materials folders`);
  if (!fs.statSync(real).isFile()) throw new Error(`${what}: expected a regular image file`);
  return real;
}

/** A stand-in src for the dry compose that checks an image insert before its file is copied. */
const PENDING_SRC = 'assets/pending.png';
type Prepared = { params: Args; copy?: () => Promise<Args> };

/** An image's src checked to be an existing assets/ file, or its from checked and readied to copy into assets/ once the insert passes. */
function withImage(ctx: ToolContext, args: Args): Prepared {
  if (args.kind !== 'image') return { params: args };
  if (typeof args.from !== 'string') {
    const src = typeof args.src === 'string' ? args.src : '';
    const abs = absFrom(ctx.talkRoot, src), assets = path.join(ctx.talkRoot, 'assets');
    if (!within(abs, assets) || !fs.existsSync(abs) || !within(fs.realpathSync(abs), path.join(fs.realpathSync(ctx.talkRoot), 'assets')) || !fs.statSync(abs).isFile()) {
      throw new Error(`src: expected an existing assets/ file of the talk, or give from to copy one in`);
    }
    return { params: { ...args, src: path.relative(ctx.talkRoot, abs).split(path.sep).join('/') } };
  }
  const { from, ...rest } = args;
  const real = realInside(absFrom(ctx.talkRoot, from), [ctx.talkRoot, ...ctx.materials().dirs], 'from');
  if (fs.statSync(real).size > ASSET_MAX_BYTES) throw new Error('from: the image is larger than 20 MB');
  const { addAsset } = ctx;
  if (!addAsset) throw new Error('Copying images is not available here.');
  const buf = fs.readFileSync(real), size = imageSize(buf, path.extname(real).slice(1).toLowerCase());
  const params = { ...rest, src: PENDING_SRC, ...(rest.box || rest.natural || !size ? {} : { natural: { w: size.width, h: size.height } }) };
  return { params, copy: async () => ({ ...params, src: (await addAsset({ name: path.basename(real), data: buf.toString('base64') })).path }) };
}

/** A connect's head as the ends that carry one; the connector tool's default is a head at the to end. */
const HEADS: Readonly<Record<string, readonly string[]>> = { end: ['to'], start: ['from'], both: ['from', 'to'], none: [] };

type Point = { x: number; y: number };
/** A curve's d as canvas.js draws it: M a C c1 c2 b, from exactly four points. */
function curveD(points: unknown[]): string {
  if (points.length !== 4) throw new Error('points: a curve takes exactly four points, a, c1, c2 and b');
  const [a, ...rest] = (points as Point[]).map((p) => `${p.x} ${p.y}`);
  return `M ${a} C ${rest.join(' ')}`;
}

/** Claude's connect (points and head) as the connector tool's intent: d through the points, auto anchors on attached ends. */
function asConnect(args: Args): Args {
  const { points, head = 'end', anchors, ...rest } = args;
  if (!Array.isArray(points) || points.length < 2 || !points.every((p) => point.safeParse(p).success)) throw new Error('points: expected at least two points {x, y}');
  if (!Object.hasOwn(HEADS, String(head))) throw new Error(`head: expected end, start, both or none, not ${String(head)}`);
  const heads = HEADS[String(head)];
  if (rest.route !== undefined && !CONNECT_ROUTES.includes(rest.route)) throw new Error(`route: expected straight, elbow or curve, not ${String(rest.route)}`);
  const d = rest.route === 'curve' ? curveD(points) : (points as Point[]).map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ');
  const ends = (['from', 'to'] as const).filter((e) => rest[e] !== undefined);
  const auto = Object.fromEntries(ends.map((e) => [e, 'auto']));
  return { ...rest, anchors: { ...auto, ...(anchors as object | undefined) }, d, heads };
}

/** What a convert takes from the arrow itself, so Claude may not pass it. */
const CONVERT_KEEPS = ['head', 'd', 'heads'];

/** Claude's arrowToConnector (id, from?, to?, points?) as the GUI's convert: d through the points (a straight one's default is the arrow's own ends), its head, auto anchors. */
function asConvert(ctx: ToolContext, args: Args): Args {
  const kept = CONVERT_KEEPS.filter((k) => k in args);
  if (kept.length) throw new Error(`arrowToConnector keeps the arrow's head and path; it takes no ${kept.join(', ')}`);
  const { points, ...rest } = args;
  if (points === undefined && (rest.route === 'elbow' || rest.route === 'curve')) throw new Error(`points: a ${rest.route} convert takes the points of its route from talk_layout; only a straight one defaults to the arrow's ends`);
  const arrow = freeArrowAt(ctx.talkRoot, String(args.id));
  return asConnect({ ...rest, points: points ?? [arrow.from, arrow.to], head: arrow.head });
}

/** The params checked and composed, refused before anything is written. */
function composed(ctx: ToolContext, params: Args) {
  const problems = buildParamCheckers['talk.compose'](params);
  if (problems.length) throw new Error(problems.join('\n'));
  return composeAt(ctx.talkRoot, params as unknown as ComposeIntent, { made: 'claude' });
}

const refLines = (r: ComposeDeleteResult) => [
  ...r.jsRefs.slice(0, MAX_REFS).map((j) => `JS motion left in ${j.file}@${j.range[0]}-${j.range[1]} (${j.beat}, ${j.method}${j.sel ? ` ${j.sel}` : ''}).`),
  ...(r.stepRefs ?? []).slice(0, MAX_REFS).map((s) => `Build step left: ${s.beat} step ${s.index} (${s.sel}).`),
];

function errorText(e: unknown): string {
  const code = e instanceof RpcError ? (e.data as { code?: unknown } | undefined)?.code : undefined;
  return `${(e as Error).message}${typeof code === 'string' ? ` (${code})` : ''}`;
}

const between = (i: { from?: string; to?: string }) => [i.from, i.to].map((e) => (e === undefined ? 'a free end' : `#${e}`)).join(' to ');

async function runCompose(ctx: ToolContext, raw: Args) {
  if (!CLAUDE_COMPOSE_INTENTS.has(String(raw.intent))) return text(`intent: expected insert, delete, duplicate, connect or arrowToConnector, not ${String(raw.intent)}`, true);
  if (!ctx.edit) return text('Element edits are not available here.', true);
  try {
    const given = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined));
    const prep = withImage(ctx, given.intent === 'connect' ? asConnect(given) : given.intent === 'arrowToConnector' ? asConvert(ctx, given) : given);
    const dry = composed(ctx, prep.params);
    const params = prep.copy ? await prep.copy() : prep.params;
    const r = prep.copy ? composed(ctx, params) : dry;
    const intent = params as unknown as ComposeIntent;
    const done = await ctx.edit(r.op as EditParams);
    if ('jsRefs' in r) return text([editReport(`Deleted ${(params.ids as string[]).map((i) => `#${i}`).join(', ')}.`, done), ...refLines(r)].join('\n'));
    const ids = r.ids.map((i) => `#${i}`).join(', ');
    if (intent.intent === 'insert') return text(editReport(`Inserted ${ids} at beat ${intent.beat}.`, done, intent.beat));
    if (intent.intent === 'connect') return text(editReport(`Connected ${between(intent)} as #${r.ids[0]} at beat ${intent.beat}.`, done, intent.beat));
    if (intent.intent === 'arrowToConnector') return text(editReport(`Converted #${intent.id} into a connector from ${between(intent)}.`, done));
    return text(editReport(`Duplicated as ${ids}.`, done));
  } catch (e) {
    return text(errorText(e), true);
  }
}

export function composeTools(ctx: ToolContext): TalkTool[] {
  return [{
    name: 'talk_compose',
    writes: true,
    description: 'Adds, deletes, duplicates or connects scene elements, or converts a free arrow into a connector, exactly as the GUI does, marked as made by Claude, as one undoable edit (copying an image in is its own undo step). insert: kind (text, box, ellipse, image, arrow...), beat (it enters there and leaves at the next chapter), optional root, box {x, y, w, h} or at {x, y}, text; an image takes src (an existing assets/ path) or from (a file in the talk or a materials folder, copied into assets/); an arrow takes from/to points and head. delete: ids (element ids, or one address); their build steps go too. duplicate: ids, or html with root, moved by dx, dy; steps: false skips copying their build steps. connect: a connector that stays attached, in the <root>-x-wires layer: beat, root, from and/or to element ids, points (stage px, at least two, ends on the elements as talk_layout gives them, or validate --render reports connector-stale), head (end, start, both or none; default end), optional anchors {from, to} (auto, a side or corner, or an x,y fraction) and route (straight, elbow, or curve with exactly four points a, c1, c2, b). An auto anchor sits where the outline meets the line to the other end, so connect, run validate --render, and if it reports connector-stale connect again with the points of the route its message quotes. arrowToConnector: id (a free x-arrow), from and/or to element ids, optional anchors, route and points (a straight route defaults to the arrow\'s two ends; elbow and curve need points, a curve exactly four; no head, d or heads, the arrow keeps its own); a converted arrow cannot be converted again, so give points on the route from talk_layout, run validate --render, and if it reports connector-stale ask the user to undo the convert in the app, then convert again with the points of the route its message quotes. It keeps the arrow\'s id, ends, head, stroke and build steps, so convert an arrow this way instead of deleting and redrawing it.',
    shape: {
      intent: z.string().describe('insert, delete, duplicate, connect or arrowToConnector'),
      kind: z.string().optional(), beat: z.string().optional(), root: z.string().optional(),
      box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(), at: point.optional(),
      text: z.string().optional(), src: z.string().optional(), alt: z.string().optional(),
      from: z.union([point, z.string()]).optional().describe('An arrow\'s start point, for an image the file to copy in, or a connector\'s from element id'),
      to: z.union([point, z.string()]).optional().describe('An arrow\'s end point, or a connector\'s to element id'),
      points: z.array(point).optional(), anchors: z.object({ from: z.string().optional(), to: z.string().optional() }).optional(), route: z.string().optional(), head: z.string().optional(), natural: z.object({ w: z.number(), h: z.number() }).optional(),
      id: z.string().optional().describe('The free arrow an arrowToConnector converts'), ids: z.array(z.string()).optional(), html: z.string().optional(), dx: z.number().optional(), dy: z.number().optional(), steps: z.boolean().optional(),
    },
    handler: (args) => runCompose(ctx, args),
  }];
}
