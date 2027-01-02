// policy.ts — what canUseTool does with each tool call (PLAN 6.1, 12.7).
//
//   reads (Read, Glob, Grep, LS, NotebookRead) inside the talk or a materials folder  allow
//   writes (Write, Edit, MultiEdit, NotebookEdit) inside the talk                       allow, and the
//       predicted content is announced to the watcher so the change is labelled 'claude'
//   writes to the talk's .sage, .git or .claude folders                                  always ask (no saved rule)
//   the app's own tools, Skill, ToolSearch, TodoWrite                                   allow
//   AskUserQuestion                                                                     deny (no UI for it;
//       Claude asks in its reply instead)
//   anything else (Bash, writes outside the talk, reads elsewhere, web, subagents)      ask the app, unless
//       a rule the user saved with "Allow for this talk" (.sage/permissions.json) matches
//
// Pure functions plus a tiny store, so the policy is unit-tested without an SDK process.
import fs from 'node:fs';
import path from 'node:path';
import { absFrom, realRelInside, realWithin, within } from './paths.ts';

export const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']);
export const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
export const SAFE_TOOLS = new Set(['Skill', 'ToolSearch', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet']);
export const APP_TOOL_PREFIX = 'mcp__talk__';

/** A saved "Allow for this talk" grant. */
export interface PermissionRule {
  tool: string;
  /** Bash: the command's first two words. File tools: an absolute folder. WebFetch: a host. */
  prefix?: string;
}

export interface PolicyContext {
  talkRoot: string;
  /** Folders reads are free in: the talk and its materials. */
  readRoots: string[];
  rules: readonly PermissionRule[];
}

export interface Announce { rel: string; content: string }

export type Decision =
  | { kind: 'allow'; announce?: Announce; why: string }
  | { kind: 'deny'; message: string }
  | { kind: 'ask'; reason: string; rule: PermissionRule; scope: string; path?: string };

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

const WILDCARD = /[*?[\]{}]/;

/**
 * The folder a Glob pattern searches from: its segments before the first wildcard, resolved
 * against `dir`. A `..` after a wildcard can climb anywhere, so it searches from the file system root.
 */
export function globBase(dir: string, pattern: string): string {
  const segs = pattern.split(/[\\/]/);
  const wild = segs.findIndex((s) => WILDCARD.test(s));
  if (wild >= 0 && segs.slice(wild).includes('..')) return path.parse(path.resolve(dir)).root;
  return absFrom(dir, (wild < 0 ? segs : segs.slice(0, wild)).join('/') || '.');
}

/** The path argument of a file tool, absolute. Glob/Grep without a path search the cwd; Glob from its pattern's base. */
export function toolPath(toolName: string, input: Record<string, unknown>, talkRoot: string): string | undefined {
  const p = str(input.file_path) ?? str(input.notebook_path) ?? str(input.path);
  const dir = p ? absFrom(talkRoot, p) : undefined;
  const pattern = str(input.pattern);
  if (toolName === 'Glob' && pattern) return globBase(dir ?? talkRoot, pattern);
  if (dir) return dir;
  if (toolName === 'Glob' || toolName === 'Grep' || toolName === 'LS') return talkRoot;
  return undefined;
}

/** Talk folders that steer the app, git or Claude Code itself (saved grants, the resumed session, hooks). */
const CONTROL_DIRS = new Set(['.sage', '.git', '.claude']);
const isControl = (rel: string | null): boolean => rel !== null && CONTROL_DIRS.has(rel.split('/')[0]!);

const SHELL_META = /[;&|`$<>(){}\n\\]/;

/** First two words of a simple command; null for anything with shell metacharacters. */
export function bashPrefix(command: string): string | null {
  const c = command.trim();
  if (!c || SHELL_META.test(c)) return null;
  return c.split(/\s+/).slice(0, 2).join(' ');
}

export function matches(rule: PermissionRule, toolName: string, input: Record<string, unknown>, talkRoot: string): boolean {
  if (rule.tool !== toolName) return false;
  if (rule.prefix === undefined) return true;
  if (toolName === 'Bash') {
    const c = str(input.command);
    const p = c ? bashPrefix(c) : null;
    // A rule is only ever saved for a simple command; compound commands always ask again.
    return p !== null && (p === rule.prefix || (c!.trim() + ' ').startsWith(rule.prefix + ' '));
  }
  if (toolName === 'WebFetch') {
    try { return new URL(str(input.url) ?? '').host === rule.prefix; } catch { return false; }
  }
  const p = toolPath(toolName, input, talkRoot);
  return p !== undefined && within(p, rule.prefix);
}

/** The rule "Allow for this talk" would save for this call, and how to describe it. */
export function ruleFor(toolName: string, input: Record<string, unknown>, talkRoot: string): { rule: PermissionRule; scope: string } {
  if (toolName === 'Bash') {
    const c = str(input.command) ?? '';
    const p = bashPrefix(c);
    // Compound commands get an exact-match rule, which matches() never accepts, so they keep asking.
    return p ? { rule: { tool: 'Bash', prefix: p }, scope: `Bash commands starting with "${p}"` } : { rule: { tool: 'Bash', prefix: c.trim() }, scope: 'this exact command' };
  }
  if (toolName === 'WebFetch') {
    let host = '';
    try { host = new URL(str(input.url) ?? '').host; } catch { /* no host */ }
    return host ? { rule: { tool: 'WebFetch', prefix: host }, scope: `WebFetch from ${host}` } : { rule: { tool: 'WebFetch' }, scope: 'WebFetch' };
  }
  const p = toolPath(toolName, input, talkRoot);
  if (p) {
    const dir = READ_TOOLS.has(toolName) && toolName !== 'Read' ? p : path.dirname(p);
    const shown = path.relative(talkRoot, dir) || '.';
    return { rule: { tool: toolName, prefix: dir }, scope: `${toolName} in ${shown}` };
  }
  return { rule: { tool: toolName }, scope: `every ${toolName} call` };
}

/** Applies Edit / MultiEdit / Write to the current file text; null when the result cannot be predicted. */
export function predictWrite(toolName: string, input: Record<string, unknown>, current: string | null): string | null {
  if (toolName === 'Write') return typeof input.content === 'string' ? input.content : null;
  const apply = (text: string, e: Record<string, unknown>): string | null => {
    const o = e.old_string, n = e.new_string;
    if (typeof o !== 'string' || typeof n !== 'string') return null;
    if (o === '') return text === '' ? n : null;
    const i = text.indexOf(o);
    if (i < 0) return null;
    return e.replace_all === true ? text.split(o).join(n) : text.slice(0, i) + n + text.slice(i + o.length);
  };
  if (current === null) return null;
  if (toolName === 'Edit') return apply(current, input);
  if (toolName === 'MultiEdit' && Array.isArray(input.edits)) {
    let t: string | null = current;
    for (const e of input.edits) { if (t === null || typeof e !== 'object' || !e) return null; t = apply(t, e as Record<string, unknown>); }
    return t;
  }
  return null;
}

function readText(p: string): string | null {
  try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
}

export function decide(toolName: string, input: Record<string, unknown>, ctx: PolicyContext): Decision {
  if (toolName.startsWith(APP_TOOL_PREFIX) || SAFE_TOOLS.has(toolName)) return { kind: 'allow', why: 'app tool' };
  if (toolName === 'AskUserQuestion') {
    return { kind: 'deny', message: 'The SAGE chat pane cannot show multiple-choice questions. Ask the user in your reply and wait for their answer.' };
  }
  const p = toolPath(toolName, input, ctx.talkRoot);
  // Symlinks are resolved first, so a link inside the talk cannot reach a file outside it.
  if (READ_TOOLS.has(toolName) && p && realWithin(p, ctx.readRoots)) return { kind: 'allow', why: 'read in talk or materials' };
  const rel = WRITE_TOOLS.has(toolName) && p ? realRelInside(ctx.talkRoot, p) : null;
  // A write to a control file always asks: no auto-allow and no saved rule, so Claude cannot grant itself Bash.
  if (isControl(rel)) {
    const { rule, scope } = ruleFor(toolName, input, ctx.talkRoot);
    return { kind: 'ask', reason: `${rel} controls SAGE, git or Claude Code; changing it needs your approval.`, rule, scope, path: p! };
  }
  if (p && rel !== null) {
    const content = predictWrite(toolName, input, readText(p));
    return content === null ? { kind: 'allow', why: 'write in talk' } : { kind: 'allow', why: 'write in talk', announce: { rel, content } };
  }
  if (ctx.rules.some((r) => matches(r, toolName, input, ctx.talkRoot))) return { kind: 'allow', why: 'saved rule' };
  const { rule, scope } = ruleFor(toolName, input, ctx.talkRoot);
  let reason: string;
  if (WRITE_TOOLS.has(toolName)) reason = 'Writes outside the talk folder need your approval.';
  else if (READ_TOOLS.has(toolName)) reason = 'Reads outside the talk and its materials need your approval.';
  else if (toolName === 'Bash') reason = 'Shell commands can change files anywhere.';
  else reason = `${toolName} is not pre-approved in SAGE.`;
  return { kind: 'ask', reason, rule, scope, ...(p ? { path: p } : {}) };
}

/** A well formed rule. "Allow for this talk" never saves a Bash or write rule without a prefix, so one is not honoured. */
function validRule(r: unknown): r is PermissionRule {
  if (!r || typeof (r as PermissionRule).tool !== 'string') return false;
  const { tool, prefix } = r as PermissionRule;
  if (prefix === undefined) return tool !== 'Bash' && !WRITE_TOOLS.has(tool);
  return typeof prefix === 'string';
}

/** "Allow for this talk" grants, persisted in <talk>/.sage/permissions.json. */
export class PermissionStore {
  private list: PermissionRule[] = [];
  constructor(readonly talkRoot: string) { this.list = PermissionStore.read(talkRoot); }

  static file(talkRoot: string) { return path.join(talkRoot, '.sage', 'permissions.json'); }

  static read(talkRoot: string): PermissionRule[] {
    try {
      const j = JSON.parse(fs.readFileSync(PermissionStore.file(talkRoot), 'utf8')) as { rules?: unknown };
      return Array.isArray(j.rules) ? j.rules.filter(validRule) : [];
    } catch { return []; }
  }

  get rules(): readonly PermissionRule[] { return this.list; }

  add(rule: PermissionRule) {
    if (this.list.some((r) => r.tool === rule.tool && r.prefix === rule.prefix)) return;
    this.list.push(rule);
    const f = PermissionStore.file(this.talkRoot);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ rules: this.list }, null, 2) + '\n');
  }
}
