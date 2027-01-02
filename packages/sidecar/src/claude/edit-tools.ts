// edit-tools.ts: talk_edit, one leaf op of talk.edit written as Claude (F5.9). The ops are the
// GUI's own, through the same sidecar checks and core edits, so Claude's bytes match the app's.
// The table is deny by default: presets go through talk_preset_save, beat timing and structure
// through the beat tools, and anything else not listed here is refused before any write. A batch
// (F5.10) runs listed ops as one Claude edit, under caps checked before any write. Group and SVG
// part ops (F5.12) take the GUI's sidecar path too, so the motion guard refuses the same cases.
import { checkFragment, sceneElements } from '@sage/core';
import { z } from 'zod';
import { editParamCheckers, RpcError, type EditParams, type LeafOpName } from '../protocol.ts';
import { editReport } from './element-tools.ts';
import { text, type TalkTool, type ToolContext, type ToolResult } from './tools.ts';

/** The leaf ops Claude may send through talk_edit. */
export const CLAUDE_EDIT_OPS: ReadonlySet<LeafOpName> = new Set<LeafOpName>([
  'setText', 'setStyle', 'setAttr', 'deleteElement', 'reorderElement', 'insertElement', 'pasteElement',
  'setArrow', 'setHold', 'setBuilds', 'setCue', 'deleteCue', 'insertCue',
  'groupElements', 'ungroupElement', 'setSvgAttrs', 'insertSvgElement', 'deleteSvgParts',
]);

/** Ops that write a new element, whose made arg is always Claude's. */
const MADE_OPS: ReadonlySet<string> = new Set(['insertElement', 'pasteElement', 'groupElements']);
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

// SVG tags and attributes that run script or embed HTML; core's allowlist refuses them too.
const SVG_TAGS_REFUSED: ReadonlySet<string> = new Set(['script', 'foreignobject']);
const isHandlerOrLink = (name: string) => /^on/i.test(name) || /(^|:)href$/i.test(name);
const isScriptUrl = (v: unknown) => typeof v === 'string' && /^\s*javascript:/i.test(v);

/** Why an SVG part write is refused: script or foreignObject, on* or href attributes, javascript: values. */
function svgProblem(op: string, args: Record<string, unknown>): string | null {
  if (op === 'insertSvgElement' && SVG_TAGS_REFUSED.has(String(args.tag).toLowerCase())) return `<${String(args.tag)}> is never inserted (bad-tag)`;
  const attrs = Object.entries(record(args.attrs) ?? {});
  const bad = attrs.find(([n, v]) => isHandlerOrLink(n) || isScriptUrl(v));
  if (bad) return `${bad[0]} is not written on an SVG part (unsafe-attr)`;
  const isMade = op === 'setSvgAttrs' && attrs.some(([n]) => n.toLowerCase() === 'data-made');
  return isMade ? 'data-made is set only when Claude inserts a part (unsafe-attr)' : null;
}

/** Why Claude's args for `op` are refused before the sidecar sees them, or null. */
function claudeProblem(op: string, args: Record<string, unknown>): string | null {
  if (op === 'setText' && typeof args.html === 'string') return textProblem(args.html);
  if (op === 'setSvgAttrs' || op === 'insertSvgElement') return svgProblem(op, args);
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

/** Batch caps: every step costs a compute; setText, the cue ops and the group ops (D4.5's guard) each record the talk. */
export const MAX_CLAUDE_BATCH = 50;
export const MAX_CLAUDE_RECORDING_OPS = 20;
const RECORDING_OPS: ReadonlySet<string> = new Set(['setText', 'setCue', 'deleteCue', 'insertCue', 'groupElements', 'ungroupElement']);

const record = (v: unknown): Record<string, unknown> | null =>
  (v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** The args with made forced to Claude's: the made arg, or an inserted SVG part's data-made. */
function claudeMade(op: string, given: Record<string, unknown>): Record<string, unknown> {
  if (MADE_OPS.has(op)) return { ...given, made: 'claude' };
  // A malformed attrs passes through unchanged, so the protocol checker refuses it.
  if (op !== 'insertSvgElement' || (given.attrs !== undefined && !record(given.attrs))) return given;
  return { ...given, attrs: { ...record(given.attrs), 'data-made': 'claude' } };
}

/** One leaf op made ready for the sidecar (made forced to Claude's), or why Claude may not send it. */
function prepareLeaf(op: string, raw: unknown): { params: EditParams } | { error: string } {
  if (!(CLAUDE_EDIT_OPS as ReadonlySet<string>).has(op)) return { error: refusal(op) };
  const args = claudeMade(op, record(raw) ?? {});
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
    return { error: `A batch holds at most ${MAX_CLAUDE_RECORDING_OPS} setText, cue and group ops (each records the talk), not ${recording}. Split it.` };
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
        'setCue {ref, key: {method, sel, nth, text}, set: {t?, dur?, method?, opts?}}, deleteCue {ref, key}, insertCue {ref, cue: {method, sel, t, dur?, opts?}},',
        'groupElements {ids, id, box: {left, top, width, height}, children: {[id]: {left, top}}}, ungroupElement {id, children: {[id]: {left, top}}},',
        'setSvgAttrs {id, attrs: {[name]: number | string | null}}, insertSvgElement {parent, tag, attrs?, text?, index?}, deleteSvgParts {keys} (ids or addresses, one scene).',
        'ref is a beat as chapter.beat; root is a .scene element id; cue keys come from talk_element. Elements, groups and SVG parts you insert, paste or group are marked made by Claude.',
        `batch {title, ops: [{op, args}, ...]} applies up to ${MAX_CLAUDE_BATCH} of these ops (at most ${MAX_CLAUDE_RECORDING_OPS} setText, cue and group ops) as one undo step; a refused step refuses the whole batch.`,
        'Presets go through talk_preset_save; beats and notes through talk_insert_beat and talk_set_notes.',
      ].join(' '),
      shape: {
        op: z.string().describe('The edit op, such as setStyle, or batch'),
        args: z.record(z.string(), z.unknown()).describe('The op\'s args, as listed above'),
      },
      handler: (args) => runEdit(ctx, args),
    },
  ];
}
