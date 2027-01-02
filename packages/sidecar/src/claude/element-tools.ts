// element-tools.ts: the app tools that read and change scene elements (F5a). They run the same
// core functions as the GUI in process: talk_element wraps talk.element's elementInfo and adds the
// talkCues rows that animate the element; talk_insert_element runs talk.compose's insert with made
// 'claude' and applies its batch through talk.edit; talk_delete_element runs compose delete, then talk.edit
// as Claude; talk_builds reads and sets a beat's build steps; talk_cues lists one beat's rows, marked literal,
// locked or build. editReport is the shared report of an element or spine edit.
import {
  BUILTIN_PRESETS, EditError, PRIMITIVE_KINDS, checkBuildStep, loadTalk, lowerPresetStep, parseAddress, presetCatalog, recordTalk, sceneElements,
  selectorProblem, talkCues, type LoadedTalk, type PresetCatalog, type TalkCue,
} from '@sage/core';
import { z } from 'zod';
import { compose, composeAt } from '../build/compose.ts';
import { elementInfo } from '../build/elements.ts';
import { containedMotion, sceneFiles, sceneFor } from '../edit.ts';
import {
  buildParamCheckers, isElementId, RpcError, type ComposeDeleteResult, type ComposeInsertIntent, type EditParams, type EditResult, type ElementBuild, type JsRef,
} from '../protocol.ts';
import { truncate } from './paths.ts';
import { findHold, fmtDiag, r3, text, type TalkTool, type ToolContext } from './tools.ts';
import { elementLabel } from './translate.ts';

const MAX_DIAGNOSTICS = 10;
/** Characters of an element's outerHTML (and of its id list) that one talk_element call returns. */
const MAX_HTML = 4000;
/** JS ref rows (and build step rows) that one talk_delete_element call lists, and the characters of each selector. */
const MAX_REFS = 20;
const MAX_SEL = 200;
/** Steps, and characters of each, that one talk_builds get lists. */
const MAX_LISTED_STEPS = 50;
const MAX_STEP_CHARS = 400;
/** Rows that one talk_cues call lists. */
const MAX_CUE_ROWS = 200;
const BAD_ID = 'id: expected an element id such as c5-eye (letters, digits, _ and -)';
const BAD_KEY = 'id: expected an element id or address, such as c5-eye or tin>div.issue';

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

const ESCAPES: Record<string, string> = { '\\': '\\\\', '\t': '\\t', '\n': '\\n', '\r': '\\r', '\u2028': '\\u2028', '\u2029': '\\u2029' };

/** Talk-file text with its tabs, line breaks and backslashes written as visible escapes, so it cannot forge a row. */
const esc = (s: string) => s.replace(/[\\\t\n\r\u2028\u2029]/g, (ch) => ESCAPES[ch]!);

/** Origin and method with its selector, extent, and where the row is written. */
function cueCols(c: TalkCue): string[] {
  const what = `${c.origin === 'build' ? `build ${c.build}` : 'js'} ${esc(c.method)}${c.sel ? ` ${esc(c.sel)}` : ''}`;
  const where = c.file && c.range ? `${esc(c.file)}@${c.range[0]}-${c.range[1]}` : 'talk.json builds';
  return [what, span(c), where];
}

const editable = (c: TalkCue) => `editable: ${c.editable.join(', ') || 'none'}`;

/** One motion row: beat, the cueCols, and whether it can be edited. */
const cueLine = (c: TalkCue) => [c.beat, ...cueCols(c), c.lock ? `locked: ${c.lock}` : editable(c)].join('\t');

/** A talk_cues row's mark and last column: build (a talk.json step), literal (its listed fields can be
 *  edited in place) or locked (with why). */
function mark(c: TalkCue): [string, string] {
  if (c.origin === 'build') return ['build', 'edit with talk_builds'];
  if (c.lock) return ['locked', c.lock];
  return c.editable.length ? ['literal', editable(c)] : ['locked', 'no literal fields'];
}

const literalLine = (c: TalkCue) => {
  const [m, last] = mark(c);
  return [m, ...cueCols(c), last].join('\t');
};

async function describeCues(ctx: ToolContext, key: string): Promise<{ text: string; isError?: boolean }> {
  const h = findHold((await ctx.layout()).holds, key);
  if (!h) return { text: `no beat matches "${key}". Call talk_layout for the list.`, isError: true };
  const talk = containedMotion(ctx.talkRoot, loadTalk(ctx.talkRoot));
  const rows = talkCues(talk, recordTalk(talk), { ref: h.beat });
  const head = `Motion rows of ${h.beat} ("${h.label}", hold ${h.index}): ${rows.length}.`;
  if (!rows.length) return { text: head };
  const more = rows.length > MAX_CUE_ROWS ? [`... ${rows.length - MAX_CUE_ROWS} more rows; Read the motion file for the rest.`] : [];
  const cols = 'Columns: literal, locked or build, origin and method, beat time, source, editable fields or lock.';
  return { text: [`${head} ${cols}`, ...rows.slice(0, MAX_CUE_ROWS).map(literalLine), ...more].join('\n') };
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
  const motion = containedMotion(root, talk);
  const rows = talkCues(motion, recordTalk(motion)).filter((r) => r.targets.some(animates));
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

const sel = (v: string | null) => (v ? ` ${truncate(v, MAX_SEL)}` : '');
const jsRefLine = (j: JsRef) => `${j.beat}\t${j.file}@${j.range[0]}-${j.range[1]}\t${j.method}${sel(j.sel)}`;
/** At most MAX_REFS rows, then how many were left out. */
const capped = <T>(xs: readonly T[], line: (x: T) => string) =>
  [...xs.slice(0, MAX_REFS).map(line), ...(xs.length > MAX_REFS ? [`(${xs.length - MAX_REFS} more)`] : [])];

/** Every beat of the chapters whose scene file holds the element: they all lose it. */
function sceneBeats(talk: LoadedTalk, key: string): string[] {
  const path = sceneFor(talk, parseAddress(key)?.base ?? key).path;
  const inScene = new Set([...talk.chapters, ...(talk.publicChapter ? [talk.publicChapter] : [])].filter((c) => c.scene?.path === path).map((c) => c.id));
  const { chapters, public: pub } = talk.spine!;
  return [...chapters, ...(pub ? [{ ...pub, id: pub.id ?? 'public' }] : [])]
    .filter((c) => inScene.has(c.id)).flatMap((c) => c.beats.map((b) => `${c.id}.${b.id}`));
}

/** The beats a delete touches: those whose builds it rewrote, whose JS still names it, whose steps it left, then those showing it. */
function affectedBeats(d: ComposeDeleteResult, shown: readonly string[]): string[] {
  const ops = d.op.op === 'batch' ? d.op.args.ops : [];
  const built = ops.flatMap((o) => (o.op === 'setBuilds' ? [(o.args as { ref: string }).ref] : []));
  return [...new Set([...built, ...d.jsRefs.map((j) => j.beat), ...(d.stepRefs ?? []).map((x) => x.beat), ...shown])];
}

/**
 * The head ends with the first affected beat (for the canvas to follow, as editReport requires),
 * then the next line counts the JS refs the author must still fix.
 */
function deleteReport(key: string, d: ComposeDeleteResult, shown: readonly string[], r: EditResult): string {
  const beats = affectedBeats(d, shown);
  const n = d.jsRefs.length;
  const refs = n ? `${n} JS ref${n === 1 ? '' : 's'} remain${n === 1 ? 's' : ''}.` : 'No JS refs remain.';
  const head = `Deleted ${elementLabel(key)}${beats.length ? ` at beat ${beats[0]}` : ''}.`;
  const steps = d.stepRefs ?? [];
  const lines = [
    refs,
    beats.length ? `Affected beats: ${beats.join(', ')}.` : 'Affected beats: none.',
    ...(n ? ['JS refs still naming it (edit them out). Columns: beat, source, method and selector.', ...capped(d.jsRefs, jsRefLine)] : []),
    ...(steps.length ? ['Build steps that may still name it (edit them out):', ...capped(steps, (x) => `${x.beat}\tstep ${x.index}\t${truncate(x.sel, MAX_SEL)}`)] : []),
  ];
  // No beat: a delete sets no hold, and the warnings of every affected beat are worth reading.
  return editReport([head, ...lines].join('\n'), r);
}

type Step = Record<string, unknown>;
const isStep = (v: unknown): v is Step => typeof v === 'object' && v !== null && !Array.isArray(v);
const plural = (n: number) => `${n} build step${n === 1 ? '' : 's'}`;

type RawBeat = { id?: unknown; builds?: unknown };
type RawTalk = { chapters?: { id?: unknown; beats?: RawBeat[] }[]; public?: { id?: unknown; beats?: RawBeat[] }; presets?: unknown } | null;

/**
 * The beat's current entries, as written in talk.json (the parsed spine reorders keys; malformed
 * entries are kept so a write never drops them), null when it has no builds key, and the preset catalog.
 */
function beatBuilds(root: string, ref: string): { steps: unknown[] | null; catalog: PresetCatalog } {
  const raw = loadTalk(root).raw as RawTalk;
  const pub = raw?.public;
  const chapters = [...(raw?.chapters ?? []), ...(pub ? [{ ...pub, id: pub.id ?? 'public' }] : [])];
  const dot = ref.indexOf('.');
  const beat = chapters.find((c) => c.id === ref.slice(0, dot))?.beats?.find((b) => b.id === ref.slice(dot + 1));
  const steps = beat?.builds === undefined ? null : Array.isArray(beat.builds) ? beat.builds : [];
  return { steps, catalog: presetCatalog(raw?.presets, BUILTIN_PRESETS).catalog };
}

function selProblems(sel: unknown): string[] {
  if (typeof sel !== 'string' || !sel.trim()) return ['sel must be a non-empty string'];
  const bad = selectorProblem(sel);
  return bad ? [`sel ${JSON.stringify(sel)} is not a valid CSS selector: ${bad}`] : [];
}

/**
 * What is wrong with one step: checkBuildStep's errors and unknown keys, then an unknown preset or
 * any preset problem (unknown, mistyped or clamped params, a bad dur), then a missing or invalid sel.
 */
function stepProblems(step: unknown, catalog: PresetCatalog): string[] {
  if (!isStep(step)) return ['a step must be an object'];
  const sel = selProblems(step.sel);
  const { errors, warnings } = checkBuildStep(step);
  if (errors.length || typeof step.preset !== 'string') return [...errors, ...warnings, ...sel];
  if (!catalog.has(step.preset)) return [`"${step.preset}" is not a known preset`, ...warnings, ...sel];
  const { problems } = lowerPresetStep({ ...step, sel: String(step.sel ?? ''), preset: step.preset }, catalog);
  return [...problems.map((m) => `preset "${step.preset}": ${m}`), ...warnings, ...sel];
}

/** Each problem of `steps` as one line, or [] when every step may be written. */
function stepsProblems(steps: unknown, catalog: PresetCatalog): string[] {
  if (!Array.isArray(steps)) return ['- steps must be an array of step objects'];
  if (!steps.length) return ['- steps is empty: give at least one step'];
  return steps.flatMap((s, i) => stepProblems(s, catalog).map((m) => `- step ${i}: ${m}`));
}

type BuildsPlan = { next: Step[] | null; head: string } | { error: string };

/** The new builds an action asks for, with the head of its report, or why it cannot run. */
function planBuilds(args: Record<string, unknown>, ref: string, current: unknown[] | null, catalog: PresetCatalog): BuildsPlan {
  const at = `at beat ${ref}.`;
  const steps = current ?? [];
  if (args.action === 'remove') {
    const sel = typeof args.sel === 'string' ? args.sel : '';
    if (!sel.trim()) return { error: 'remove needs sel (the selector of the steps to drop).' };
    const kept = steps.filter((s) => !(isStep(s) && s.sel === sel));
    if (kept.length === steps.length) return { error: `No build step of ${ref} has sel ${sel}.` };
    return { next: kept.length ? kept as Step[] : null, head: `Removed ${plural(steps.length - kept.length)} of ${sel} ${at}` };
  }
  const isClear = args.action === 'set' && (args.steps === null || (Array.isArray(args.steps) && !args.steps.length));
  if (isClear) return current ? { next: null, head: `Removed the builds ${at}` } : { error: `Beat ${ref} has no builds to remove.` };
  const problems = stepsProblems(args.steps, catalog);
  if (problems.length) return { error: ['No build steps were written:', ...problems].join('\n') };
  const given = args.steps as Step[];
  return args.action === 'add'
    ? { next: [...steps as Step[], ...given], head: `Added ${plural(given.length)} ${at}` }
    : { next: given, head: `Set ${plural(given.length)} ${at}` };
}

/** The get report: one row per entry, capped at MAX_LISTED_STEPS rows of MAX_STEP_CHARS characters. */
function listBuilds(h: { beat: string; index: number; label: string }, steps: unknown[]): string {
  const head = `Builds of ${h.beat} (hold ${h.index}, "${h.label}"): ${steps.length ? `${plural(steps.length)}. Columns: index, step.` : 'none.'}`;
  const rows = steps.slice(0, MAX_LISTED_STEPS).map((s, i) => truncate(`${i}\t${JSON.stringify(s)}`, MAX_STEP_CHARS));
  const left = steps.length - rows.length;
  return [head, ...rows, ...(left > 0 ? [`(${left} more steps left out)`] : [])].join('\n');
}

function buildsTool(ctx: ToolContext): TalkTool {
  return {
    name: 'talk_builds',
    writes: true,
    description: 'Reads or changes a beat\'s declarative build steps in talk.json (the same setBuilds as the app). action get lists them; set replaces them (steps null removes them); add appends steps; remove drops every step whose sel equals sel. A step is {sel, effect (in, out, show, hide) or preset (a preset id), t (seconds into the beat; optional for start with or after), start, dur, ease, stagger, repeat, params}. Every step is checked first, so a bad step or an unknown preset writes nothing. Use this instead of editing builds in talk.json by hand.',
    shape: {
      beat: z.string().describe("The beat: 'chapter.beat', its id, its label, or a 1-based hold number"),
      action: z.enum(['get', 'set', 'add', 'remove']).describe('get, set, add or remove'),
      steps: z.array(z.record(z.string(), z.unknown())).nullable().optional().describe('For set (null removes the builds) and add'),
      sel: z.string().optional().describe('For remove: the sel of the steps to drop, such as #c5-eye'),
    },
    handler: async (args) => {
      if (!['get', 'set', 'add', 'remove'].includes(String(args.action))) return text('action must be get, set, add or remove.', true);
      const h = findHold((await ctx.layout()).holds, String(args.beat ?? ''));
      if (!h) return text(`no beat matches "${String(args.beat)}". Call talk_layout for the list.`, true);
      const { steps, catalog } = beatBuilds(ctx.talkRoot, h.beat);
      if (args.action === 'get') return text(listBuilds(h, steps ?? []));
      if (!ctx.edit) return text('Spine edits are not available here.', true);
      const plan = planBuilds(args, h.beat, steps, catalog);
      if ('error' in plan) return text(plan.error, true);
      try {
        const r = await ctx.edit({ op: 'setBuilds', args: { ref: h.beat, builds: plan.next as never } });
        return text(editReport(plan.head, r, h.beat));
      } catch (e) {
        return text((e as Error).message, true);
      }
    },
  };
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
    {
      name: 'talk_delete_element',
      writes: true,
      description: 'Deletes one element (by id, or by address for an id-less one) from its scene file the way the app\'s Delete does, in one undoable edit written as Claude. By id, the talk.json build steps targeting it or an id inside go too; by address, no steps are removed and the ones that may still name it are listed. Reports the affected beats, the JS motion calls that still name it and those listed steps, which you then edit out.',
      shape: { id: z.string().describe('The element id, such as c5-eye, or an address such as tin>div.issue') },
      handler: async (args) => {
        const key = String(args.id ?? '').trim().replace(/^#/, '');
        if (!isElementId(key) && !parseAddress(key)) return text(BAD_KEY, true);
        if (!ctx.edit) return text('Element edits are not available here.', true);
        try {
          const d = composeAt(ctx.talkRoot, { intent: 'delete', ids: [key] }) as ComposeDeleteResult;
          const shown = sceneBeats(loadTalk(ctx.talkRoot), key);
          return text(deleteReport(key, d, shown, await ctx.edit(d.op as EditParams)));
        } catch (e) {
          return text(errorText(e), true);
        }
      },
    },
    buildsTool(ctx),
    {
      name: 'talk_cues',
      description: 'The JS and build motion rows of one beat (the same rows as talk_element, for the whole beat): each is literal (its listed fields can be edited in place) or locked (with why: loop, conditional, helper, absolute, computed, unparsed, or no literal fields; edit the motion file by hand), or build (a talk.json build step: change it with talk_builds), with its beat time and source range.',
      shape: { beat: z.string().describe("The beat: 'chapter.beat', its id, its label, or a 1-based hold number") },
      handler: async (args) => {
        try {
          const r = await describeCues(ctx, String(args.beat ?? ''));
          return text(r.text, r.isError);
        } catch (e) {
          return text((e as Error).message, true);
        }
      },
    },
  ];
}
