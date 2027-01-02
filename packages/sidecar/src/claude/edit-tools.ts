// edit-tools.ts: talk_edit, one leaf op of talk.edit written as Claude (F5.9). The ops are the
// GUI's own, through the same sidecar checks and core edits, so Claude's bytes match the app's.
// The table is deny by default: presets go through talk_preset_save, beat timing and structure
// through the beat tools, and anything else not listed here is refused before any write. A batch
// (F5.10) runs listed ops as one Claude edit, under caps checked before any write.
// talk_compose (F5.11) runs the GUI's compose in process for the intents Claude may
// use, with made 'claude', then applies the op through talk.edit as Claude. An image comes from the
// talk's assets/, or is copied in from the talk or a materials folder through the checked assets.add.
import fs from 'node:fs';
import path from 'node:path';
import { checkFragment, imageSize, sceneElements } from '@sage/core';
import { z } from 'zod';
import { composeAt } from '../build/compose.ts';
import {
  ASSET_MAX_BYTES, buildParamCheckers, editParamCheckers, RpcError, type ComposeDeleteResult, type ComposeIntent, type EditParams, type LeafOpName,
} from '../protocol.ts';
import { editReport } from './element-tools.ts';
import { absFrom, within } from './paths.ts';
import { text, type TalkTool, type ToolContext, type ToolResult } from './tools.ts';

/** The leaf ops Claude may send through talk_edit. */
export const CLAUDE_EDIT_OPS: ReadonlySet<LeafOpName> = new Set<LeafOpName>([
  'setText', 'setStyle', 'setAttr', 'deleteElement', 'reorderElement', 'insertElement', 'pasteElement',
  'setArrow', 'setHold', 'setBuilds', 'setCue', 'deleteCue', 'insertCue',
]);

/** Ops that write a new element, whose data-made is always Claude's. */
const MADE_OPS: ReadonlySet<string> = new Set(['insertElement', 'pasteElement']);
const BEAT_OPS: ReadonlySet<string> = new Set(['insertBeat', 'deleteBeat', 'duplicateBeat', 'moveBeat', 'setNotes', 'stretchBeat', 'setBeat', 'setChapter']);

/** Why `op` is not in the table, pointing at the tool that does it when there is one. */
function refusal(op: string): string {
  if (op === 'setPreset') return 'talk_edit does not write presets. Use talk_preset_save, which checks the preset, dry-runs it and marks it made by Claude.';
  if (BEAT_OPS.has(op)) return `talk_edit does not take ${op}: beat timing and structure stay with the beat tools (talk_insert_beat, talk_set_notes).`;
  return `talk_edit does not take "${op}". It takes only: ${[...CLAUDE_EDIT_OPS].join(', ')}.`;
}

// The void tags checkFragment allows; any other element must close itself (in SVG) or have an end tag.
const VOID: ReadonlySet<string> = new Set(['br', 'img', 'col']);

/** Why setText's html is refused, or null: it must pass checkFragment, carry no data-made, hold no
 * comment or CDATA, and be balanced (no stray end tag, no unclosed element) so it stays inside #id. */
function textProblem(html: string): string | null {
  if (/<[!?]/.test(html)) return 'no comments, CDATA or processing instructions (unsafe-html)';
  const safe = checkFragment(html, 'element');
  if (!('ok' in safe)) return `${safe.detail} (unsafe-html)`;
  const els = sceneElements(html);
  if (els.some((e) => e.attrs.has('data-made'))) return 'data-made is set only by insertElement and pasteElement (unsafe-attr)';
  const inSvg = (i: number): boolean => i >= 0 && (els[i]!.tag === 'svg' || inSvg(els[i]!.parent));
  const isClosed = (e: (typeof els)[number], i: number) => !!e.loc.endTag || VOID.has(e.tag)
    || (inSvg(i) && html.slice(e.loc.startTag!.startOffset, e.loc.startTag!.endOffset).endsWith('/>'));
  const ends = html.match(/<\/[A-Za-z]/g)?.length ?? 0;
  const isBalanced = els.every(isClosed) && ends === els.filter((e) => e.loc.endTag).length;
  return isBalanced ? null : 'the html is not balanced: every element closes inside it, with no stray end tag (unsafe-html)';
}

/** Why Claude's args for `op` are refused before the sidecar sees them, or null. */
function claudeProblem(op: string, args: Record<string, unknown>): string | null {
  if (op === 'setText' && typeof args.html === 'string') return textProblem(args.html);
  const isMade = op === 'setAttr' && typeof args.name === 'string' && args.name.toLowerCase() === 'data-made';
  return isMade ? 'data-made is set only by insertElement and pasteElement (unsafe-attr)' : null;
}

/** The message of a failed edit, with its EditFailed code (unsafe-attr, no-element, ...) when it has one. */
function failure(e: unknown): string {
  const code = e instanceof RpcError ? (e.data as { code?: string } | undefined)?.code : undefined;
  return `${e instanceof Error ? e.message : String(e)}${code ? ` (${code})` : ''}`;
}

/** The report's head: the element or the beat the op changed ('at beat' lets the canvas follow).
 * Element ops name only the id, so by design they do not move the canvas. */
function head(op: string, args: Record<string, unknown>): { head: string; beat?: string } {
  if (typeof args.ref === 'string') return { head: `Applied ${op} at beat ${args.ref}.`, beat: args.ref };
  return { head: typeof args.id === 'string' ? `Applied ${op} to #${args.id}.` : `Applied ${op}.` };
}

const MAX_TITLE_IN_HEAD = 80;

/** A batch's head: its title on one line (so it cannot end in a forged 'at beat'), and the beat when every step names the same one. */
function batchHead(title: string, steps: readonly EditParams[]): { head: string; beat?: string } {
  const shown = title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_IN_HEAD);
  const refs = new Set(steps.map((s) => (s.args as { ref?: unknown }).ref));
  const [ref] = refs;
  if (refs.size === 1 && typeof ref === 'string') return { head: `Applied batch "${shown}" at beat ${ref}.`, beat: ref };
  return { head: `Applied batch "${shown}".` };
}

/** Batch caps: every step costs a compute, and setText and the cue ops each record the talk. */
export const MAX_CLAUDE_BATCH = 50;
export const MAX_CLAUDE_RECORDING_OPS = 20;
const RECORDING_OPS: ReadonlySet<string> = new Set(['setText', 'setCue', 'deleteCue', 'insertCue']);

const record = (v: unknown): Record<string, unknown> | null =>
  (v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** One leaf op made ready for the sidecar (made forced to Claude's), or why Claude may not send it. */
function prepareLeaf(op: string, raw: unknown): { params: EditParams } | { error: string } {
  if (!(CLAUDE_EDIT_OPS as ReadonlySet<string>).has(op)) return { error: refusal(op) };
  const given = record(raw) ?? {};
  const args = MADE_OPS.has(op) ? { ...given, made: 'claude' } : given;
  const refused = claudeProblem(op, args);
  return refused ? { error: `talk_edit refused ${op}: ${refused}` } : { params: { op, args } as EditParams };
}

/** A Claude batch {title, ops} made ready as one talk.edit batch, or why it is refused: caps first, then each step. */
function prepareBatch(raw: unknown): { params: EditParams } | { error: string } {
  const a = record(raw) ?? {};
  const ops = a.ops;
  if (typeof a.title !== 'string' || !a.title.trim()) return { error: 'A batch needs a non-empty title, the name of its one undo step.' };
  if (!Array.isArray(ops) || ops.length < 1 || ops.length > MAX_CLAUDE_BATCH) {
    return { error: `A batch holds 1 to ${MAX_CLAUDE_BATCH} ops, not ${Array.isArray(ops) ? ops.length : 'none'}.` };
  }
  const recording = ops.filter((o) => RECORDING_OPS.has(String(record(o)?.op))).length;
  if (recording > MAX_CLAUDE_RECORDING_OPS) {
    return { error: `A batch holds at most ${MAX_CLAUDE_RECORDING_OPS} setText and cue ops (each records the talk), not ${recording}. Split it.` };
  }
  const steps: EditParams[] = [];
  for (const [i, o] of ops.entries()) {
    const r = prepareLeaf(String(record(o)?.op ?? ''), record(o)?.args);
    if ('error' in r) return { error: `step ${i + 1}: ${r.error}` };
    steps.push(r.params);
  }
  return { params: { op: 'batch', args: { title: a.title, ops: steps } } as EditParams };
}

async function runEdit(ctx: ToolContext, raw: Record<string, unknown>): Promise<ToolResult> {
  if (!ctx.edit) return text('Edits are not available here.', true);
  const op = String(raw.op ?? '');
  const ready = op === 'batch' ? prepareBatch(raw.args) : prepareLeaf(op, raw.args);
  if ('error' in ready) return text(ready.error, true);
  const problems = editParamCheckers['talk.edit'](ready.params);
  if (problems.length) return text(`The ${op} args are not valid:\n${problems.map((p) => `- ${p}`).join('\n')}`, true);
  try {
    const r = await ctx.edit(ready.params);
    const h = ready.params.op === 'batch' ? batchHead(ready.params.args.title, ready.params.args.ops) : head(op, record(raw.args) ?? {});
    return text(editReport(h.head, r, 'beat' in h ? h.beat : undefined));
  } catch (e) {
    return text(failure(e), true);
  }
}

/** Deny by default: the compose intents Claude may run (not 'id', which writes nothing). */
export const CLAUDE_COMPOSE_INTENTS: ReadonlySet<string> = new Set(['insert', 'delete', 'duplicate']);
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

async function runCompose(ctx: ToolContext, raw: Args) {
  if (!CLAUDE_COMPOSE_INTENTS.has(String(raw.intent))) return text(`intent: expected insert, delete or duplicate, not ${String(raw.intent)}`, true);
  if (!ctx.edit) return text('Element edits are not available here.', true);
  try {
    const prep = withImage(ctx, Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined)));
    const dry = composed(ctx, prep.params);
    const params = prep.copy ? await prep.copy() : prep.params;
    const r = prep.copy ? composed(ctx, params) : dry;
    const intent = params as unknown as ComposeIntent;
    const done = await ctx.edit(r.op as EditParams);
    if ('jsRefs' in r) return text([editReport(`Deleted ${(params.ids as string[]).map((i) => `#${i}`).join(', ')}.`, done), ...refLines(r)].join('\n'));
    const ids = r.ids.map((i) => `#${i}`).join(', ');
    if (intent.intent === 'insert') return text(editReport(`Inserted ${ids} at beat ${intent.beat}.`, done, intent.beat));
    return text(editReport(`Duplicated as ${ids}.`, done));
  } catch (e) {
    return text(errorText(e), true);
  }
}

export function editTools(ctx: ToolContext): TalkTool[] {
  return [
    {
      name: 'talk_edit',
      writes: true,
      description: [
        'Applies one edit op to the talk, the same op the SAGE app\'s GUI sends, written as yours (one undo step, exact inverse). op is one of:',
        'setText {id, html} (balanced, safe markup with no data-made), setStyle {id, style: {left?, top?, width?, height?, fontSize?, color?, background?, borderColor?, borderWidth?, borderStyle?, borderRadius?, opacity?, zIndex?, ...}} (numbers are px, null removes),',
        'setAttr {id, name, value: string | true | null} (no on* handlers or script URLs), deleteElement {id}, reorderElement {id, to: front | back | forward | backward | {index}},',
        'insertElement {kind: text | box | ellipse | image | arrow, root, id, box: {x, y, w, h} (arrow: arrow: {from, to, head?, width?} instead), text?, src?, alt?},',
        'pasteElement {id, root, html, dx, dy}, setArrow {id, from: {x, y}, to: {x, y}, head?: end | both | none, width?: 1 to 24},',
        'setHold {ref, hold}, setBuilds {ref, builds: [{sel, t?, effect | preset, ...}] | null},',
        'setCue {ref, key: {method, sel, nth, text}, set: {t?, dur?, method?, opts?}}, deleteCue {ref, key}, insertCue {ref, cue: {method, sel, t, dur?, opts?}}.',
        'ref is a beat as chapter.beat; root is a .scene element id; cue keys come from talk_element. Elements you insert or paste are marked made by Claude.',
        `batch {title, ops: [{op, args}, ...]} applies up to ${MAX_CLAUDE_BATCH} of these ops (at most ${MAX_CLAUDE_RECORDING_OPS} setText and cue ops) as one undo step; a refused step refuses the whole batch.`,
        'Presets go through talk_preset_save; beats and notes through talk_insert_beat and talk_set_notes.',
      ].join(' '),
      shape: {
        op: z.string().describe('The edit op, such as setStyle, or batch'),
        args: z.record(z.string(), z.unknown()).describe('The op\'s args, as listed above'),
      },
      handler: (args) => runEdit(ctx, args),
    },
    {
      name: 'talk_compose',
      writes: true,
      description: 'Adds, deletes or duplicates scene elements exactly as the GUI does, marked as made by Claude, as one undoable edit (copying an image in is its own undo step). insert: kind (text, box, ellipse, image, arrow...), beat (it enters there and leaves at the next chapter), optional root, box {x, y, w, h} or at {x, y}, text; an image takes src (an existing assets/ path) or from (a file in the talk or a materials folder, copied into assets/); an arrow takes from/to points and head. delete: ids (element ids, or one address); their build steps go too. duplicate: ids, or html with root, moved by dx, dy; steps: false skips copying their build steps.',
      shape: {
        intent: z.string().describe('insert, delete or duplicate'),
        kind: z.string().optional(), beat: z.string().optional(), root: z.string().optional(),
        box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(), at: point.optional(),
        text: z.string().optional(), src: z.string().optional(), alt: z.string().optional(),
        from: z.union([point, z.string()]).optional().describe('An arrow\'s start point, or for an image the file to copy in'),
        to: point.optional(), head: z.string().optional(), natural: z.object({ w: z.number(), h: z.number() }).optional(),
        ids: z.array(z.string()).optional(), html: z.string().optional(), dx: z.number().optional(), dy: z.number().optional(), steps: z.boolean().optional(),
      },
      handler: (args) => runCompose(ctx, args),
    },
  ];
}
