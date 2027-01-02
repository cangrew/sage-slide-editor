// The drift guard between the app tools that write and the three lists that make the canvas follow
// them: SPINE_TOOLS (the translator reads the beat from the result), app-core's EDITING_TOOLS and
// the Mac app's ClaudeChat.editingTools (the chat follows and badges the beat). The sidecar depends
// on neither, so those two literals are read as text. A write tool missing from a list edits
// silently, and a list entry that names no write tool is stale or misspelled.
import fs from 'node:fs';
import path from 'node:path';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { talkTools, type TalkTool, type ToolContext } from '../src/claude/tools.ts';
import { SPINE_TOOLS, spineToolBeat, Translator } from '../src/claude/translate.ts';
import { REPO_ROOT } from './helpers.ts';

const CHAT = path.join(REPO_ROOT, 'packages/app-core/src/claude-chat.ts');
const SWIFT_CHAT = path.join(REPO_ROOT, 'apps/mac/Sources/SageTalkCore/ClaudeChat.swift');

/** The quoted names in the list literal `list` matches in `file`. */
function listLiteral(file: string, list: RegExp, quote: RegExp): ReadonlySet<string> {
  const m = list.exec(fs.readFileSync(file, 'utf8'));
  if (!m) throw new Error(`no ${list} literal in ${file}`);
  return new Set([...m[1]!.matchAll(quote)].map((x) => x[1]!));
}
/** The names in the `EDITING_TOOLS ... = new Set([...])` literal of claude-chat.ts. */
const editingTools = () => listLiteral(CHAT, /export const EDITING_TOOLS\b[^=]*=\s*new Set\(\[([^\]]*)\]\)/, /'([^']+)'/g);
/** The names in the `static let editingTools: Set<String> = [...]` literal of ClaudeChat.swift. */
const swiftEditingTools = () => listLiteral(SWIFT_CHAT, /static let editingTools: Set<String> = \[([^\]]*)\]/, /"([^"]+)"/g);

interface Lists { spine: ReadonlySet<string>; editing: ReadonlySet<string>; swift: ReadonlySet<string> }
const LIST_NAMES: Record<keyof Lists, string> = {
  spine: 'SPINE_TOOLS (translate.ts)',
  editing: 'EDITING_TOOLS (app-core claude-chat.ts)',
  swift: 'editingTools (mac ClaudeChat.swift)',
};
const realLists = (): Lists => ({ spine: SPINE_TOOLS, editing: editingTools(), swift: swiftEditingTools() });

/**
 * Each write tool missing from a list, and each list entry (the talk_* ones of the chat lists,
 * which also hold the file tools) that names no write tool, as one problem line.
 */
function drift(tools: readonly TalkTool[], lists: Lists): string[] {
  const writers = new Set(tools.filter((t) => t.writes).map((t) => t.name));
  const keys = Object.keys(LIST_NAMES) as (keyof Lists)[];
  const missing = [...writers].flatMap((name) => keys.filter((k) => !lists[k].has(name)).map((k) => `${name} is not in ${LIST_NAMES[k]}`));
  const stale = keys.flatMap((k) => [...lists[k]]
    .filter((name) => (k === 'spine' || name.startsWith('talk_')) && !writers.has(name))
    .map((name) => `${name} in ${LIST_NAMES[k]} is not a write tool`));
  return [...missing, ...stale];
}

// The handlers never run here, so the context is only a shape.
const tools = talkTools({ talkRoot: '/nowhere' } as unknown as ToolContext);

describe('write-tool drift guard', () => {
  it('marks the spine tools as writes and finds them in both lists', () => {
    const writers = tools.filter((t) => t.writes).map((t) => t.name);
    expect(writers).toEqual(expect.arrayContaining(['talk_insert_beat', 'talk_set_notes', 'talk_insert_element', 'talk_delete_element']));
    expect(drift(tools, realLists())).toEqual([]);
  });

  it('fails for a write tool missing from a list', () => {
    const fake: TalkTool = { name: 'talk_fake_write', description: '', shape: {}, writes: true, handler: async () => ({ content: [] }) };
    const lists = realLists();
    const add = (set: ReadonlySet<string>) => new Set([...set, fake.name]);
    expect(drift([...tools, fake], { ...lists, spine: add(lists.spine), editing: add(lists.editing) }))
      .toEqual(['talk_fake_write is not in editingTools (mac ClaudeChat.swift)']);
    expect(drift([...tools, fake], { ...lists, spine: add(lists.spine), swift: add(lists.swift) }))
      .toEqual(['talk_fake_write is not in EDITING_TOOLS (app-core claude-chat.ts)']);
    expect(drift([...tools, fake], lists)).toHaveLength(3);
  });

  it('fails for a list entry that names no write tool', () => {
    const lists = realLists();
    const typo = new Set([...lists.spine, 'talk_insert_elemnt']);
    expect(drift(tools, { ...lists, spine: typo })).toEqual(['talk_insert_elemnt in SPINE_TOOLS (translate.ts) is not a write tool']);
    const unflagged: TalkTool = { name: 'talk_fake_read', description: '', shape: {}, handler: async () => ({ content: [] }) };
    const add = (set: ReadonlySet<string>) => new Set([...set, unflagged.name]);
    expect(drift([...tools, unflagged], { spine: add(lists.spine), editing: add(lists.editing), swift: add(lists.swift) })).toHaveLength(3);
  });

  it('ignores tools that only read and the file tools of the chat lists', () => {
    const reader: TalkTool = { name: 'talk_fake_read', description: '', shape: {}, handler: async () => ({ content: [] }) };
    const files = new Set(['Write', 'Edit']);
    expect(drift([reader], { spine: new Set(), editing: files, swift: files })).toEqual([]);
  });
});

describe('spineToolBeat', () => {
  it('reads the spine tool heads', () => {
    expect(spineToolBeat('Inserted beat results.numbers ("Numbers") at position 2 of chapter results.')).toBe('results.numbers');
    expect(spineToolBeat('Set the notes of intro.hook ("Hook", hold 3).')).toBe('intro.hook');
  });

  it('reads the element tool form "at beat <chapter.beat>"', () => {
    expect(spineToolBeat('Inserted #c5-box into scenes/c5.html at beat tools.d4c.\nChanged: scenes/c5.html.')).toBe('tools.d4c');
    expect(spineToolBeat('Deleted #c5-box at beat tools.d4c')).toBe('tools.d4c');
  });

  it('finds no beat in other results or past the head line', () => {
    expect(spineToolBeat('Changed: nothing.')).toBeUndefined();
    expect(spineToolBeat('Deleted #c5-box.\nsomething at beat tools.d4c')).toBeUndefined();
    expect(spineToolBeat('Inserted #x at beat lonely')).toBeUndefined();
    expect(spineToolBeat('Inserted #x at beat a.b.c')).toBeUndefined();
  });

  it('reads "at beat" only where it ends the head, not from free text before it', () => {
    expect(spineToolBeat('Inserted #c5-box into scenes/at beat a.b.html at beat tools.d4c.')).toBe('tools.d4c');
    expect(spineToolBeat('Inserted #c5-box at beat tools.d4c into scenes/x at beat a.b .html.')).toBeUndefined();
    expect(spineToolBeat('Deleted #c5-box at beat tools.d4c; no JS refs remain.')).toBeUndefined();
  });
});

describe('Translator beat of a write tool row', () => {
  it('sets row.beat from the done result, not from the input or summary', () => {
    const rows: { name: string; status: string; beat?: string }[] = [];
    const t = new Translator({ talkRoot: '/nowhere', emit: (method, params) => { if (method === 'claude.tool') rows.push(params as (typeof rows)[number]); } });
    const input = { beat: 'intro.hook', notes: 'x' };
    t.handle({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'mcp__talk__talk_set_notes', input }] }, parent_tool_use_id: null } as unknown as SDKMessage);
    t.handle({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'text', text: 'Inserted #c5-box into scenes/c5.html at beat tools.d4c.\nChanged: scenes/c5.html.' }] }] }, parent_tool_use_id: null } as unknown as SDKMessage);
    expect(rows.map((r) => [r.status, r.beat])).toEqual([['running', undefined], ['done', 'tools.d4c']]);
  });
});
