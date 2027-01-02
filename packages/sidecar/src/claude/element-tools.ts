// element-tools.ts: the app tools that read and change scene elements (F5a). They run the same
// core functions as the GUI in process: talk_element wraps talk.element's elementInfo and adds the
// talkCues rows that animate the element; talk_cues lists one beat's rows, marked literal, locked or build.
// editReport is the shared report of an element or spine edit.
import { loadTalk, recordTalk, sceneElements, talkCues, type LoadedTalk, type TalkCue } from '@sage/core';
import { z } from 'zod';
import { elementInfo } from '../build/elements.ts';
import { containedMotion, sceneFiles, sceneFor } from '../edit.ts';
import { isElementId, RpcError, type EditResult, type ElementBuild } from '../protocol.ts';
import { truncate } from './paths.ts';
import { findHold, fmtDiag, r3, text, type TalkTool, type ToolContext } from './tools.ts';

const MAX_DIAGNOSTICS = 10;
/** Characters of an element's outerHTML (and of its id list) that one talk_element call returns. */
const MAX_HTML = 4000;
/** Rows that one talk_cues call lists. */
const MAX_CUE_ROWS = 200;
const BAD_ID = 'id: expected an element id such as c5-eye (letters, digits, _ and -)';

/** What an edit did: changed files, the id it assigned, the beat's new hold, and diagnostics worth reading. */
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
