// The Claude pane's and the Materials tab's words and icon choices (ClaudePane.swift,
// MaterialsView.swift). Pure, so it is unit-tested.
import type { ClaudePhase, ToolStatus } from '../../../shared/state/claude.ts';

export type IconName =
  | 'doc' | 'pencil' | 'terminal' | 'search' | 'book' | 'globe' | 'photo' | 'arrow' | 'list' | 'scope'
  | 'books' | 'plus' | 'bubble' | 'wrench' | 'folder' | 'pdf' | 'code' | 'table' | 'archive' | 'film'
  | 'paperclip' | 'pin' | 'stop' | 'send' | 'check' | 'cross' | 'hand' | 'chevron' | 'warning' | 'cpu' | 'gauge' | 'more';

const TOOL_TITLES: Readonly<Record<string, string>> = {
  talk_frame: 'Frame', talk_goto: 'Go to', talk_layout: 'Layout', talk_state: 'Canvas state',
  talk_materials: 'Materials', talk_insert_beat: 'Insert beat', talk_set_notes: 'Notes',
};

/** The row's title: friendly names for the app's tools, the SDK name otherwise. */
export function toolTitle(name: string): string {
  return TOOL_TITLES[name] ?? name;
}

const TOOL_ICONS: Readonly<Record<string, IconName>> = {
  Read: 'doc', NotebookRead: 'doc',
  Write: 'pencil', Edit: 'pencil', MultiEdit: 'pencil', NotebookEdit: 'pencil',
  Bash: 'terminal',
  Glob: 'search', Grep: 'search', LS: 'search', ToolSearch: 'search',
  Skill: 'book',
  WebFetch: 'globe', WebSearch: 'globe',
  talk_frame: 'photo', talk_goto: 'arrow', talk_layout: 'list', talk_state: 'scope',
  talk_materials: 'books', talk_insert_beat: 'plus', talk_set_notes: 'bubble',
};

export function toolIcon(name: string): IconName {
  return TOOL_ICONS[name] ?? 'wrench';
}

export const TOOL_STATUS_LABEL: Readonly<Record<ToolStatus, string>> = {
  running: 'Running', done: 'Done', error: 'Failed', denied: 'Denied',
};

/** The header's line next to the state dot. */
export function stateText(phase: ClaudePhase, statusMessage: string | undefined, sessionId: string | undefined): string {
  switch (phase) {
    case 'idle': return statusMessage ?? (sessionId === undefined ? 'Claude' : 'Ready');
    case 'starting': return statusMessage ?? 'Starting…';
    case 'running': return 'Working…';
    case 'error': return statusMessage ?? 'Error';
  }
}

export type StateTone = 'ok' | 'busy' | 'error';

export function stateTone(phase: ClaudePhase): StateTone {
  return phase === 'idle' ? 'ok' : phase === 'error' ? 'error' : 'busy';
}

export const followHelp = (follows: boolean): string => (follows
  ? 'The canvas follows the beat Claude edits. Click to pin it where you are.'
  : 'The canvas is pinned. Click to follow Claude\'s edits again.');

/** The model menu's tooltip: every model with its detail, and a note when the next message switches. */
export function modelHelp(models: readonly { label: string; detail: string }[], running: string | undefined, chosen: string): string {
  const lines = models.map((m) => `${m.label}: ${m.detail}`);
  if (running !== undefined && running !== chosen) lines.push(`The conversation is on ${running}; the next message switches it.`);
  return `Claude model for the next message.\n${lines.join('\n')}`;
}

export const EFFORT_HELP = 'Reasoning effort for the next message. Higher thinks longer and costs more.';

const FILE_ICONS: readonly [RegExp, IconName][] = [
  [/\.pdf$/i, 'pdf'],
  [/\.(png|jpe?g|gif|webp|svg|bmp|avif|ico|tiff?)$/i, 'photo'],
  [/\.(mp4|mov|webm|mkv|avi)$/i, 'film'],
  [/\.(csv|tsv|xlsx?|ods)$/i, 'table'],
  [/\.(zip|tar|gz|tgz|bz2|xz|7z)$/i, 'archive'],
  [/\.(tex|bib|sty|cls|py|js|mjs|ts|tsx|jsx|java|kt|swift|c|h|cpp|hpp|rs|go|rb|sh|json|ya?ml|toml|xml|html?|css|diff|patch|r|sql)$/i, 'code'],
];

/** The icon of a material row, by type (the file manager's icons on the Mac). */
export function fileIcon(name: string, isDirectory: boolean): IconName {
  if (isDirectory) return 'folder';
  return FILE_ICONS.find(([re]) => re.test(name))?.[1] ?? 'doc';
}

/** "Paper" for the key "paper" (Swift `capitalized`). */
export function capitalized(key: string): string {
  return key.replace(/[\p{L}\p{N}]+/gu, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

/** The last path component, for attachment chips. */
export const lastComponent = (p: string): string => p.split('/').filter(Boolean).pop() ?? p;
