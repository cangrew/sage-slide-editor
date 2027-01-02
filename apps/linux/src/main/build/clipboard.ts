// Routes Edit > Cut, Copy, Paste and Select All. Text with the focus (a field in the window, or canvas text
// with the caret) keeps the native clipboard; otherwise a registered object handler takes the
// command, and with none registered it still goes to the focused web contents. Object Copy fills
// the in-app ObjectClipboard from talk.element; Paste hands its html to talk.compose duplicate;
// object Select All selects every object the canvas shows.
import type { ElementBuild } from '@sage/app-core/build-protocol';

export const EDIT_COMMANDS = ['cut', 'copy', 'paste', 'selectAll'] as const;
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

// The App registers one at startup, so the menu reaches the edit.cut, edit.copy, edit.paste and edit.selectAll commands.
let objectHandler: ObjectEditHandler | null = null;

/** Registers (or, with null, removes) the handler that object commands go to. */
export function setObjectEditHandler(handler: ObjectEditHandler | null): void {
  objectHandler = handler;
}

/**
 * The focused elements of the talk window that keep the native edit commands: text fields, and an
 * <iframe> (the Claude panel's PDF preview), whose own document has the focus. The canvas
 * <webview> is left out: its focus is the canvas, so object commands act there.
 */
export const TEXT_FOCUS_SELECTOR = 'input, textarea, select, iframe, [contenteditable=""], [contenteditable="true"]';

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
