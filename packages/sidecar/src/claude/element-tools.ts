// element-tools.ts: the app tools that read and change scene elements (F5a). They run the same
// core functions as the GUI in process: talk_element wraps talk.element's elementInfo and adds the
// talkCues rows that animate the element; talk_delete_element runs compose delete, then talk.edit
// as Claude. editReport is the shared report of an element or spine edit.
import { loadTalk, parseAddress, recordTalk, sceneElements, talkCues, type LoadedTalk, type TalkCue } from '@sage/core';
import { z } from 'zod';
import { composeAt } from '../build/compose.ts';
import { elementInfo } from '../build/elements.ts';
import { sceneFiles, sceneFor } from '../edit.ts';
import { isElementId, RpcError, type ComposeDeleteResult, type EditParams, type EditResult, type ElementBuild, type JsRef } from '../protocol.ts';
import { truncate } from './paths.ts';
import { fmtDiag, r3, text, type TalkTool, type ToolContext } from './tools.ts';
import { elementLabel } from './translate.ts';

const MAX_DIAGNOSTICS = 10;
/** Characters of an element's outerHTML (and of its id list) that one talk_element call returns. */
const MAX_HTML = 4000;
/** JS ref rows (and build step rows) that one talk_delete_element call lists, and the characters of each selector. */
const MAX_REFS = 20;
const MAX_SEL = 200;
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
  ];
}
