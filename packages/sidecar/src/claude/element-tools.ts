// element-tools.ts: the app tools that read and change scene elements (F5a). They run the same
// core functions as the GUI in process: talk_element wraps talk.element's elementInfo and adds the
// talkCues rows that animate the element. editReport is the shared report of an element or spine edit.
import {
  BUILTIN_PRESETS, checkBuildStep, loadTalk, lowerPresetStep, presetCatalog, recordTalk, sceneElements, selectorProblem, talkCues,
  type LoadedTalk, type PresetCatalog, type TalkCue,
} from '@sage/core';
import { z } from 'zod';
import { elementInfo } from '../build/elements.ts';
import { sceneFiles, sceneFor } from '../edit.ts';
import { isElementId, RpcError, type EditResult, type ElementBuild } from '../protocol.ts';
import { truncate } from './paths.ts';
import { findHold, fmtDiag, r3, text, type TalkTool, type ToolContext } from './tools.ts';

const MAX_DIAGNOSTICS = 10;
/** Characters of an element's outerHTML (and of its id list) that one talk_element call returns. */
const MAX_HTML = 4000;
/** Steps, and characters of each, that one talk_builds get lists. */
const MAX_LISTED_STEPS = 50;
const MAX_STEP_CHARS = 400;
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
    buildsTool(ctx),
  ];
}
