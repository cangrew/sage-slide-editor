// element-tools.ts: the app tools that read and change scene elements (F5a). They run the same
// core functions as the GUI in process: talk_element wraps talk.element's elementInfo and adds the
// talkCues rows that animate the element; talk_insert_element runs talk.compose's insert with made
// 'claude' and applies its batch through talk.edit. editReport is the shared report of an element or spine edit.
import { EditError, PRIMITIVE_KINDS, loadTalk, recordTalk, sceneElements, talkCues, type LoadedTalk, type TalkCue } from '@sage/core';
import { z } from 'zod';
import { compose } from '../build/compose.ts';
import { elementInfo } from '../build/elements.ts';
import { sceneFiles, sceneFor } from '../edit.ts';
import {
  buildParamCheckers, isElementId, RpcError, type ComposeInsertIntent, type EditParams, type EditResult, type ElementBuild,
} from '../protocol.ts';
import { truncate } from './paths.ts';
import { fmtDiag, r3, text, type TalkTool, type ToolContext } from './tools.ts';

const MAX_DIAGNOSTICS = 10;
/** Characters of an element's outerHTML (and of its id list) that one talk_element call returns. */
const MAX_HTML = 4000;
const BAD_ID = 'id: expected an element id such as c5-eye (letters, digits, _ and -)';

/**
 * What an edit did: changed files, the id it assigned, the beat's new hold, and diagnostics worth reading.
 * An element tool's head must end with 'at beat <chapter.beat>.' (after any path or label), which is
 * where spineToolBeat (translate.ts) reads the beat for the canvas to follow.
 */
export function editReport(head: string, r: EditResult, beat?: string): string {
  const lines = [head, `Changed: ${r.changed.join(', ') || 'nothing'}.`];
  if (r.assigned) lines.push(`Assigned id: #${r.assigned}.`);
  const h = beat ? r.holds?.find((x) => x.beat === beat) : undefined;
  if (h) lines.push(`It is hold ${h.index} at t = ${r3(h.at)} s${h.auto ? ' (an auto hold: its motion end plus holdPad until you set one)' : ''}.`);
  if (!r.ok) lines.push('The rebuild failed.');
  const ds = r.diagnostics.filter((d) => d.severity !== 'info' && (!beat || !d.beat || d.beat === beat || d.severity === 'error'));
  if (ds.length) lines.push(`Diagnostics (${ds.length}):`, ...ds.slice(0, MAX_DIAGNOSTICS).map(fmtDiag));
  return lines.join('\n');
}

const span = (c: TalkCue) => (c.start === null ? 'never ran' : `${r3(c.start)}..${r3(c.end ?? c.start)} s`);

/** One motion row: beat, origin and method with its selector, extent, where it is written, and whether it can be edited. */
function cueLine(c: TalkCue): string {
  const what = `${c.origin === 'build' ? `build ${c.build}` : 'js'} ${c.method}${c.sel ? ` ${c.sel}` : ''}`;
  const where = c.file && c.range ? `${c.file}@${c.range[0]}-${c.range[1]}` : 'talk.json builds';
  const edit = c.lock ? `locked: ${c.lock}` : `editable: ${c.editable.join(', ') || 'none'}`;
  return [c.beat, what, span(c), where, edit].join('\t');
}

const buildLine = (b: ElementBuild) => `${b.beat}\tstep ${b.index}\t${JSON.stringify(b.step)}`;

/** elementInfo takes the first of two same-id elements in one file; say so instead of describing either. */
function checkUnique(talk: LoadedTalk, id: string): void {
  const scene = sceneFor(talk, id);
  const n = sceneElements(scene.text).filter((e) => e.id === id).length;
  if (n > 1) throw new Error(`#${id} appears ${n} times in ${scene.path}. Read that scene file, or rename one of the ids.`);
}

/** Ids in `ids` written more than once across the scene files: a '#id' motion key cannot say which copy it animates. */
function sharedIds(talk: LoadedTalk, ids: string[]): string[] {
  const all = [...sceneFiles(talk).values()].flatMap((f) => sceneElements(f.text).map((e) => e.id));
  return ids.filter((i) => all.filter((x) => x === i).length > 1);
}

/** Whether element key `t` (#id plus child indices, the id written raw) is #k or an unnamed element under it. */
const keyUnder = (t: string, k: string) => t.startsWith(`#${k}`) && /^(\/\d+)*$/.test(t.slice(k.length + 1));

/** The first `max` code units of `s`, one fewer when the cut would split a surrogate pair. */
function cutAt(s: string, max: number): string {
  const c = s.charCodeAt(max - 1);
  return s.slice(0, c >= 0xd800 && c <= 0xdbff ? max - 1 : max);
}

function describeElement(root: string, id: string): string {
  const talk = loadTalk(root);
  checkUnique(talk, id);
  const info = elementInfo(talk, id);
  // The builds cover the element and every id inside it, so the motion rows do too. A target key is
  // the nearest id'd ancestor-or-self plus child indices (#c5-total/1). Shared inner ids are left out.
  const shared = sharedIds(talk, info.ids.filter((i) => i !== id));
  const keys = info.ids.filter((i) => !shared.includes(i));
  const animates = (t: string) => keys.some((k) => keyUnder(t, k));
  const rows = talkCues(talk, recordTalk(talk)).filter((r) => r.targets.some(animates));
  const kept = cutAt(info.html, MAX_HTML);
  const made = info.made ? `made by ${info.made === 'claude' ? 'Claude' : 'the app'}` : 'made by the author';
  return [
    `#${id} in ${info.scene} (root #${info.root}), ${made}.`,
    `Ids inside: ${truncate(info.ids.join(', '), MAX_HTML)}.`,
    kept.length < info.html.length ? `${kept}\n(${info.html.length - kept.length} more characters cut; Read ${info.scene} for the rest)` : info.html,
    info.builds.length ? `Builds (${info.builds.length}) naming it or an element inside:` : 'Builds: none.',
    ...info.builds.map(buildLine),
    rows.length ? `Motion rows (${rows.length}) animating it or an element inside. Columns: beat, origin and method, beat time, source, editability.` : 'Motion rows: none.',
    ...rows.map(cueLine),
    ...(shared.length ? [`Motion on ${shared.map((i) => `#${i}`).join(', ')} is left out: each of those ids is also written elsewhere in the scene files, so its rows may animate another copy.`] : []),
  ].join('\n');
}

/** sceneFor asks for a scene on a duplicate id, which talk_element cannot take: say what Claude can do instead. */
function errorText(e: unknown): string {
  const msg = (e as Error).message;
  const dup = e instanceof RpcError && (e.data as { code?: string } | undefined)?.code === 'duplicate-element';
  return dup ? `${msg.replace(/; name the scene$/, '')}. Read those scene files, or rename one of the ids.` : msg;
}

const point = z.object({ x: z.number(), y: z.number() });
const INSERT_SHAPE = {
  kind: z.enum([...PRIMITIVE_KINDS, 'arrow']).describe('What to add'),
  beat: z.string().describe("The 'chapter.beat' it appears at; it fades in there and out where its chapter ends (unless its chapter is the last of its cut)"),
  root: z.string().optional().describe('The .scene root to add it under; default: the only root of the chapter\'s scene'),
  box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional().describe('Stage box in px (1920x1080); not for an arrow'),
  at: point.optional().describe('Centre of a default box or arrow, instead of box or from and to'),
  from: point.optional().describe('Arrow only: the tail, with to'),
  to: point.optional().describe('Arrow only: the head end, with from'),
  head: z.enum(['end', 'both', 'none']).optional().describe('Arrow only: arrowheads (default end)'),
  text: z.string().optional().describe('Text only: its words'),
  src: z.string().optional().describe('Image only: a talk-relative path such as assets/fig.png'),
  alt: z.string().optional().describe('Image only: alt text'),
  natural: z.object({ w: z.number(), h: z.number() }).optional().describe('Image only: its pixel size, to fit the default box'),
};

/** The insert intent from the tool's arguments, checked as talk.compose checks it. */
function insertIntent(args: Record<string, unknown>): ComposeInsertIntent | string {
  const intent = { ...Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined)), intent: 'insert' };
  const problems = buildParamCheckers['talk.compose'](intent);
  return problems.length ? problems.join('; ') : intent as ComposeInsertIntent;
}

async function insertHandler(ctx: ToolContext, args: Record<string, unknown>) {
  if (!ctx.edit) return text('Element edits are not available here.', true);
  const intent = insertIntent(args);
  if (typeof intent === 'string') return text(intent, true);
  const talk = loadTalk(ctx.talkRoot);
  if (!talk.spine) return text('talk.json cannot be loaded', true);
  let composed: ReturnType<typeof compose>;
  try {
    composed = compose(talk, intent, { made: 'claude' });
  } catch (e) {
    if (e instanceof EditError) return text(e.message, true);
    throw e;
  }
  const { op, ids: [id] } = composed;
  const [insertOp, , exitOp] = op!.args.ops;
  const root = (insertOp!.args as { root: string }).root;
  // insertLifetimeOps composes an exit step only when a later chapter of the same cut starts.
  const exitRef = (exitOp?.args as { ref?: string } | undefined)?.ref;
  const tail = exitRef ? ` and a fade out at beat ${exitRef}.` : '; it stays to the end of the talk.';
  const r = await ctx.edit(op as EditParams);
  return text(editReport(`Inserted #${id} (${intent.kind}) into #${root} at beat ${intent.beat}, with a fade in there${tail}`, r, intent.beat));
}

export function elementTools(ctx: ToolContext): TalkTool[] {
  return [
    {
      name: 'talk_element',
      description: 'One element of the talk\'s scene files by id: its scene, its outerHTML as written, the ids inside it, who made it (data-made), the talk.json build steps that name it, and the JS and build motion rows that animate it or an element inside it (with their beat times and which fields can be edited).',
      shape: { id: z.string().describe('The element id, such as c5-eye') },
      handler: async (args) => {
        const id = String(args.id ?? '').trim().replace(/^#/, '');
        if (!isElementId(id)) return text(BAD_ID, true);
        try {
          return text(describeElement(ctx.talkRoot, id));
        } catch (e) {
          return text(errorText(e), true);
        }
      },
    },
    {
      name: 'talk_insert_element',
      writes: true,
      description: 'Adds a text, box, ellipse, image or arrow to the scene of a beat\'s chapter, exactly as the app\'s insert does (marked data-made="claude"), with a build step that fades it in at that beat and out where the chapter ends (no fade out when its chapter is the last of its cut). Give box (or from and to for an arrow), or at to centre the default size. Use this instead of writing new elements into scene files by hand.',
      shape: INSERT_SHAPE,
      handler: (args) => insertHandler(ctx, args),
    },
  ];
}
