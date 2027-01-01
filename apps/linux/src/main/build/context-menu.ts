// The element context menu the canvas's right-click asks for (modelled on thumbs/beat-menu.ts).
// Pure: it says what the menu holds; install.ts pops it up. Later areas add their items through
// registerContextItems, so this file need not change for them.
import type { CanvasMessage } from '@sage/app-core/inspector-canvas';
import { commandSchema, type Command } from '../../shared/commands.ts';
import type { ARRANGE_DIRECTIONS } from '../../shared/commands/build.ts';
import type { AppState, CanvasObject } from '../../shared/state.ts';
import { canArrange, canDuplicate } from './menu.ts';

export type ContextMenuItem =
  | { kind: 'action'; label: string; command: Command | undefined; enabled: boolean }
  | { kind: 'submenu'; label: string; items: ContextMenuItem[] }
  | { kind: 'separator' };

/** What a provider sees: the selected object (null when the right-click hit nothing) and the state. */
export interface ContextInfo { selection: CanvasObject | null; state: AppState }
export interface ContextItem { label: string; command: Command; enabled: boolean }
export type ContextItemsProvider = (info: ContextInfo) => readonly ContextItem[];

let providers: readonly ContextItemsProvider[] = [];

/** Adds items for the selections a provider matches, inserted before Ask Claude; returns its removal. */
export function registerContextItems(provider: ContextItemsProvider): () => void {
  providers = [...providers, provider];
  return () => { providers = providers.filter((p) => p !== provider); };
}

/** A menu message is believed only when it names the current selection (or nothing, with none). */
export function menuShown(msg: Extract<CanvasMessage, { type: 'menu' }>, s: AppState): boolean {
  return (msg.id ?? null) === (s.editing.selection?.id ?? null);
}

const ARRANGE: readonly [string, (typeof ARRANGE_DIRECTIONS)[number]][] = [
  ['Bring to Front', 'front'], ['Bring Forward', 'forward'], ['Send Backward', 'backward'], ['Send to Back', 'back'],
];

// The selection id comes from the canvas page, so every command is re-checked against its schema.
const action = (label: string, command: Command | undefined, enabled: boolean): ContextMenuItem =>
  ({ kind: 'action', label, command, enabled: enabled && commandSchema.safeParse(command).success });

export type ProviderErrorHandler = (err: unknown) => void;
const logProviderError: ProviderErrorHandler = (err) => { console.error('a context menu items provider failed:', err); };

/** Each provider's items; one that throws is reported and skipped, so it cannot break the menu. */
function extraItems(info: ContextInfo, onError: ProviderErrorHandler): ContextItem[] {
  return providers.flatMap((p) => {
    try { return [...p(info)]; } catch (err) { onError(err); return []; }
  });
}

export function contextMenuItems(s: AppState, hasClip: boolean, onProviderError = logProviderError): ContextMenuItem[] {
  const selection = s.editing.selection;
  const editable = s.editing.canEdit && !s.playback.playing && s.editing.textEditing === null;
  const object = canDuplicate(s);
  const arrange = canArrange(s);
  const id = selection?.id;
  const ask: Command | undefined = id ? { type: 'claude.askAbout', id, topic: 'element' } : undefined;
  const extras = extraItems({ selection, state: s }, onProviderError)
    .map((i) => action(i.label, i.command, i.enabled));
  return [
    action('Cut', { type: 'edit.cut' }, object),
    action('Copy', { type: 'edit.copy' }, object),
    action('Paste', { type: 'edit.paste' }, editable && hasClip),
    action('Duplicate', { type: 'build.duplicate' }, object),
    action('Delete', { type: 'build.delete' }, editable && !!selection),
    { kind: 'separator' },
    { kind: 'submenu', label: 'Arrange', items: ARRANGE.map(([label, to]) => action(label, { type: 'build.arrange', to }, arrange)) },
    { kind: 'separator' },
    // No commands yet: the Timing and Animation steps give them one.
    action('Appear here', undefined, false),
    action('Leave here', undefined, false),
    action('Add Animation…', undefined, false),
    { kind: 'separator' },
    ...extras,
    action('Ask Claude about this', ask, true),
  ];
}
