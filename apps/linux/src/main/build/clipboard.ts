// Routes Edit > Cut, Copy and Paste. Text with the focus (a field in the window, or canvas text
// with the caret) keeps the native clipboard; otherwise a registered object handler takes the
// command, and with none registered it still goes to the focused web contents. Object Copy fills
// the in-app ObjectClipboard from talk.element; Paste hands its html to talk.compose duplicate,
// or with the ObjectClipboard empty inserts the system clipboard's image.
import { clipboard } from 'electron';
import type { ElementBuild } from '@sage/app-core/build-protocol';

export const EDIT_COMMANDS = ['cut', 'copy', 'paste'] as const;
export type EditCommand = (typeof EDIT_COMMANDS)[number];

/** The native side of the command (a WebContents). */
export type EditContents = Record<EditCommand, () => void>;

export interface ObjectEditHandler {
  run(cmd: EditCommand): Promise<void>;
  /** Whether a text field in the talk window has the focus, asked at command time. */
  textFieldFocused(): Promise<boolean>;
  /** Whether another app window (Themes, Settings, Presenter) has the focus, as App.undoElsewhere asks. */
  focusedElsewhere(): boolean;
}

export interface EditRoute {
  /** Canvas text has the caret. */
  canvasText: boolean;
  /** The focused web contents, if any. */
  contents: () => EditContents | null | undefined;
}

export type EditTarget = 'contents' | 'object' | 'none';

/** What object Copy keeps: the element's outerHTML, its build steps (not yet pasted) and the root it came from. */
export interface ObjectClip {
  html: string;
  steps: readonly ElementBuild[];
  root: string;
}

/** The app's object clipboard (the system clipboard keeps text). Empty until the first Copy or Cut. */
export class ObjectClipboard {
  private clip: ObjectClip | null = null;
  get(): ObjectClip | null { return this.clip; }
  set(clip: ObjectClip): void { this.clip = clip; }
}

/** The system clipboard's image as PNG bytes, or undefined when it holds none (Electron 45 has no readImage). */
export async function systemClipboardPng(): Promise<Uint8Array | undefined> {
  const item = (await clipboard.read()).find((i) => i.types.includes(PNG));
  return item && new Uint8Array(await (await item.getType(PNG)).arrayBuffer());
}
const PNG = 'image/png';

// The App registers one at startup, so the menu reaches the edit.cut, edit.copy and edit.paste commands.
let objectHandler: ObjectEditHandler | null = null;

/** Registers (or, with null, removes) the handler that object commands go to. */
export function setObjectEditHandler(handler: ObjectEditHandler | null): void {
  objectHandler = handler;
}

/** Runs one edit command where it belongs and says where that was. */
export async function routeEditCommand(cmd: EditCommand, route: EditRoute): Promise<EditTarget> {
  const handler = objectHandler;
  if (handler && !route.canvasText && (await objectsHaveFocus())) {
    await handler.run(cmd);
    return 'object';
  }
  const wc = route.contents();
  if (!wc) return 'none';
  wc[cmd]();
  return 'contents';
}

/**
 * Whether an object command (Cut, Copy, Paste, Duplicate) may act on the canvas now: no text field
 * in the talk window and no other app window has the focus. True with no handler registered.
 */
export async function objectsHaveFocus(): Promise<boolean> {
  const handler = objectHandler;
  return !handler || (!handler.focusedElsewhere() && !(await textFocused(handler)));
}

/** A failed focus query counts as text focus, so the command falls back to the native clipboard. */
function textFocused(handler: ObjectEditHandler): Promise<boolean> {
  return handler.textFieldFocused().catch(() => true);
}
