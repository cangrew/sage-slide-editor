// Splits streamed Markdown into blocks the pane draws: fenced code, headings, list items and
// paragraphs, and parses the inline Markdown inside them into styled runs (Swift: ChatMarkdown
// in ClaudeChat.swift, where AttributedString does the inline parsing). An unclosed fence (still
// streaming) is a code block too.

export type ChatBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'bullet'; text: string }
  | { kind: 'numbered'; number: string; text: string }
  | { kind: 'code'; text: string };

/** Spaces and tabs (Swift `.whitespaces`). */
const trimBlanks = (s: string): string => s.replace(/^[ \t]+|[ \t]+$/g, '');

export function blocks(text: string): ChatBlock[] {
  const out: ChatBlock[] = [];
  let para: string[] = [];
  let code: string[] | undefined;
  const flush = () => {
    const p = para.join('\n').trim();
    if (p) out.push({ kind: 'paragraph', text: p });
    para = [];
  };
  for (const raw of text.split('\n')) {
    const line = trimBlanks(raw);
    if (line.startsWith('```')) {
      if (code) { out.push({ kind: 'code', text: code.join('\n') }); code = undefined; } else { flush(); code = []; }
      continue;
    }
    if (code) { code.push(raw); continue; }
    if (line === '') { flush(); continue; }
    const block = lineBlock(line);
    if (block) { flush(); out.push(block); } else para.push(line);
  }
  if (code) out.push({ kind: 'code', text: code.join('\n') });
  flush();
  return out;
}

/** The heading, bullet or numbered item a trimmed line is, or undefined for paragraph text. */
function lineBlock(line: string): ChatBlock | undefined {
  const h = line.search(/[^#]/);
  if (line.startsWith('#') && h > 0 && line[h] === ' ') return { kind: 'heading', level: h, text: line.slice(h).trim() };
  if (line.startsWith('- ') || line.startsWith('* ')) return { kind: 'bullet', text: line.slice(2) };
  const dot = line.indexOf('.');
  if (dot > 0 && /^\d+$/.test(line.slice(0, dot)) && line[dot + 1] === ' ') {
    return { kind: 'numbered', number: line.slice(0, dot), text: line.slice(dot + 2) };
  }
  return undefined;
}

/** A styled stretch of a paragraph: what the pane draws, with its own font per run. */
export interface Run {
  readonly text: string;
  readonly code: boolean;
  readonly strong: boolean;
  readonly emphasis: boolean;
  readonly strike: boolean;
  readonly link?: string;
}

type Style = Omit<Run, 'text'>;
type SpanKey = 'strong' | 'emphasis' | 'strike';
const PLAIN: Style = { code: false, strong: false, emphasis: false, strike: false };

/** A run with the given style flags (all off by default). */
export function run(text: string, style: Partial<Style> = {}): Run {
  return { text, ...PLAIN, ...style };
}

const sameStyle = (a: Style, b: Style): boolean =>
  a.code === b.code && a.strong === b.strong && a.emphasis === b.emphasis && a.strike === b.strike && a.link === b.link;

/** Appends a styled stretch, merging it into the previous run when the style is the same. */
function push(out: Run[], text: string, style: Style): void {
  if (text === '') return;
  const last = out.at(-1);
  if (last && sameStyle(last, style)) out[out.length - 1] = { ...last, text: last.text + text };
  else out.push({ ...style, text });
}

const ESCAPABLE = '\\`*_{}[]()#+-.!~<>|';

function runLength(s: string, at: number, ch: string): number {
  let n = 0;
  while (s[at + n] === ch) n += 1;
  return n;
}

/** Index of the next backtick run of exactly `n` backticks at or after `from`, or -1. */
function findBackticks(s: string, from: number, n: number): number {
  for (let j = from; j < s.length; j += 1) {
    if (s[j] !== '`') continue;
    const len = runLength(s, j, '`');
    if (len === n) return j;
    j += len - 1;
  }
  return -1;
}

/** The index just past what starts at `j` when it is a code span or an escape; else `j`. */
function skipOpaque(s: string, j: number): number {
  if (s[j] === '\\') return j + 2;
  if (s[j] !== '`') return j;
  const n = runLength(s, j, '`');
  const close = findBackticks(s, j + n, n);
  return close < 0 ? j + n : close + n;
}

const isBlank = (c: string | undefined): boolean => c === undefined || /\s/.test(c);
const isWord = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** The closing delimiter for one opened just before `from`, skipping code spans and escapes. */
function findClose(s: string, from: number, delim: string): number {
  for (let j = from; j < s.length;) {
    const next = skipOpaque(s, j);
    if (next !== j) { j = next; continue; }
    if (s.startsWith(delim, j) && j > from && !isBlank(s[j - 1])) {
      const single = delim.length === 1;
      const lone = !single || (s[j + 1] !== delim && s[j - 1] !== delim);
      const wordEdge = delim[0] !== '_' || !isWord(s[j + delim.length]);
      if (lone && wordEdge) return j;
    }
    j += 1;
  }
  return -1;
}

const DELIMITERS: readonly { delim: string; key: SpanKey }[] = [
  { delim: '**', key: 'strong' }, { delim: '__', key: 'strong' }, { delim: '~~', key: 'strike' },
  { delim: '*', key: 'emphasis' }, { delim: '_', key: 'emphasis' },
];

/** Index of the `]` matching the `[` at `open`, or -1. */
function findBracket(s: string, open: number): number {
  let depth = 0;
  for (let j = open; j < s.length;) {
    const next = skipOpaque(s, j);
    if (next !== j) { j = next; continue; }
    if (s[j] === '[') depth += 1;
    if (s[j] === ']') { depth -= 1; if (depth === 0) return j; }
    j += 1;
  }
  return -1;
}

function emphasisSpan(s: string, i: number): { delim: string; key: SpanKey; close: number } | undefined {
  for (const { delim, key } of DELIMITERS) {
    if (!s.startsWith(delim, i)) continue;
    if (isBlank(s[i + delim.length]) || (delim[0] === '_' && isWord(s[i - 1]))) continue;
    const close = findClose(s, i + delim.length, delim);
    if (close >= 0) return { delim, key, close };
  }
  return undefined;
}

function linkAt(s: string, i: number): { text: string; url: string; end: number } | undefined {
  const close = findBracket(s, i);
  if (close < 0 || s[close + 1] !== '(') return undefined;
  const end = s.indexOf(')', close + 2);
  if (end < 0) return undefined;
  return { text: s.slice(i + 1, close), url: s.slice(close + 2, end), end: end + 1 };
}

function parseInline(s: string, style: Style, out: Run[]): void {
  let buf = '';
  const flush = () => { push(out, buf, style); buf = ''; };
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (c === '\\' && i + 1 < s.length && ESCAPABLE.includes(s[i + 1]!)) { buf += s[i + 1]; i += 2; continue; }
    if (c === '`') {
      const n = runLength(s, i, '`');
      const close = findBackticks(s, i + n, n);
      if (close < 0) { buf += s.slice(i, i + n); i += n; continue; }
      flush();
      push(out, s.slice(i + n, close), { ...style, code: true });
      i = close + n;
      continue;
    }
    const span = emphasisSpan(s, i);
    if (span) {
      flush();
      parseInline(s.slice(i + span.delim.length, span.close), { ...style, [span.key]: true }, out);
      i = span.close + span.delim.length;
      continue;
    }
    const link = c === '[' ? linkAt(s, i) : undefined;
    if (link) {
      flush();
      parseInline(link.text, { ...style, link: link.url }, out);
      i = link.end;
      continue;
    }
    buf += c;
    i += 1;
  }
  flush();
}

/**
 * Inline Markdown of one block as styled runs. The pane gives only `code` runs a monospaced
 * font and leaves every other run on the body font: handing the renderer the parsed string with
 * its presentation intents drew a whole paragraph monospaced when it held one code span.
 */
export function runs(s: string): Run[] {
  const out: Run[] = [];
  parseInline(s, PLAIN, out);
  return out;
}
