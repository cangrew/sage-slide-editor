// edit-tools.ts: talk_edit, one leaf op of talk.edit written as Claude (F5.9). The ops are the
// GUI's own, through the same sidecar checks and core edits, so Claude's bytes match the app's.
// The table is deny by default: presets go through talk_preset_save, beat timing and structure
// through the beat tools, and anything else not listed here is refused before any write.
import { checkFragment, sceneElements } from '@sage/core';
import { z } from 'zod';
import { editParamCheckers, RpcError, type EditParams, type LeafOpName } from '../protocol.ts';
import { editReport } from './element-tools.ts';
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

async function runEdit(ctx: ToolContext, raw: Record<string, unknown>): Promise<ToolResult> {
  if (!ctx.edit) return text('Edits are not available here.', true);
  const op = String(raw.op ?? '');
  if (!(CLAUDE_EDIT_OPS as ReadonlySet<string>).has(op)) return text(refusal(op), true);
  const given = raw.args !== null && typeof raw.args === 'object' && !Array.isArray(raw.args) ? raw.args as Record<string, unknown> : {};
  const args = MADE_OPS.has(op) ? { ...given, made: 'claude' } : given;
  const params = { op, args };
  const problems = editParamCheckers['talk.edit'](params);
  if (problems.length) return text(`The ${op} args are not valid:\n${problems.map((p) => `- ${p}`).join('\n')}`, true);
  const refused = claudeProblem(op, args);
  if (refused) return text(`talk_edit refused ${op}: ${refused}`, true);
  try {
    const r = await ctx.edit(params as EditParams);
    const h = head(op, args);
    return text(editReport(h.head, r, h.beat));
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
        'setCue {ref, key: {method, sel, nth, text}, set: {t?, dur?, method?, opts?}}, deleteCue {ref, key}, insertCue {ref, cue: {method, sel, t, dur?, opts?}}.',
        'ref is a beat as chapter.beat; root is a .scene element id; cue keys come from talk_element. Elements you insert or paste are marked made by Claude.',
        'Presets go through talk_preset_save; beats and notes through talk_insert_beat and talk_set_notes.',
      ].join(' '),
      shape: {
        op: z.string().describe('The edit op, such as setStyle'),
        args: z.record(z.string(), z.unknown()).describe('The op\'s args, as listed above'),
      },
      handler: (args) => runEdit(ctx, args),
    },
  ];
}
