// context.ts: the [Context] block claude.send puts in front of the user's text (the pane's
// context chip). Everything in it is talk data, so it is untrusted: control characters become
// spaces (each field stays on its line), format characters such as bidi overrides are dropped,
// cuts never split a surrogate pair, backslashes and brackets are escaped (a selected text
// cannot close or forge the block), and each field and the whole block are capped.
import type { ClaudeSendContext } from '../protocol.ts';

/** Most characters of one field before escaping. */
export const MAX_CONTEXT_FIELD = 160;
/** Most characters of the whole block, the trailing blank line included. */
export const MAX_CONTEXT_BLOCK = 2000;

const OPEN = '[Context]';
const CLOSE = '[/Context]';
const END = `\n${CLOSE}\n\n`;
const CONTROL_RE = /[\p{Cc}\u2028\u2029]+/gu;
const FORMAT_RE = /\p{Cf}+/gu;
const LONE_HIGH_RE = /[\uD800-\uDBFF]$/;

/** The first max - 1 code units of s, less a high surrogate whose pair the cut dropped. */
const cutAt = (s: string, max: number) => {
  const cut = s.slice(0, max - 1);
  return LONE_HIGH_RE.test(cut) ? cut.slice(0, -1) : cut;
};
const cap = (s: string, max: number) => (s.length <= max ? s : `${cutAt(s, max)}…`);
const escape = (s: string) => s.replace(/[\\[\]]/g, (c) => `\\${c}`);
const clean = (s: string) => s.replace(FORMAT_RE, '').replace(CONTROL_RE, ' ').trim();
const field = (s: string) => escape(cap(clean(s), MAX_CONTEXT_FIELD));

/** Cuts the body to max characters without leaving half of an escape at the cut. */
export function capBody(body: string, max: number): string {
  if (body.length <= max) return body;
  const cut = cutAt(body, max);
  const dangling = (cut.match(/\\+$/)?.[0].length ?? 0) % 2;
  return `${cut.slice(0, cut.length - dangling)}…`;
}

/** The [Context] block for one message, ending in a blank line before the user's text. */
export function contextPreamble(ctx: ClaudeSendContext): string {
  const ids = ctx.selection.map((id) => `#${field(id)}`).join(' ');
  const lines = [
    `selection: ${ids || 'none'}`,
    ...(ctx.beat === undefined ? [] : [`beat: ${field(ctx.beat)}`]),
    ...(ctx.hold === undefined ? [] : [`hold: ${ctx.hold}`]),
    ...(ctx.label === undefined ? [] : [`label: ${field(ctx.label)}`]),
    ...(ctx.topic === undefined ? [] : [`topic: ${field(ctx.topic)}`]),
  ];
  const room = MAX_CONTEXT_BLOCK - OPEN.length - 1 - END.length;
  return `${OPEN}\n${capBody(lines.join('\n'), room)}${END}`;
}
