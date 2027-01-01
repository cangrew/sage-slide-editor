// Routes Edit > Cut, Copy and Paste. Text with the focus (a field in the window, or canvas text
// with the caret) keeps the native clipboard; otherwise a registered object handler takes the
// command, and with none registered it still goes to the focused web contents.

export const EDIT_COMMANDS = ['cut', 'copy', 'paste'] as const;
export type EditCommand = (typeof EDIT_COMMANDS)[number];

/** The native side of the command (a WebContents). */
export type EditContents = Record<EditCommand, () => void>;

export interface ObjectEditHandler {
  run(cmd: EditCommand): Promise<void>;
  /** Whether a text field in the talk window has the focus, asked at command time. */
  textFieldFocused(): Promise<boolean>;
}

export interface EditRoute {
  /** Canvas text has the caret. */
  canvasText: boolean;
  /** The focused web contents, if any. */
  contents: () => EditContents | null | undefined;
}

export type EditTarget = 'contents' | 'object' | 'none';

let objectHandler: ObjectEditHandler | null = null;

/** Registers (or, with null, removes) the handler that object commands go to. */
export function setObjectEditHandler(handler: ObjectEditHandler | null): void {
  objectHandler = handler;
}

/** Runs one edit command where it belongs and says where that was. */
export async function routeEditCommand(cmd: EditCommand, route: EditRoute): Promise<EditTarget> {
  const handler = objectHandler;
  if (handler && !route.canvasText && !(await handler.textFieldFocused())) {
    await handler.run(cmd);
    return 'object';
  }
  const wc = route.contents();
  if (!wc) return 'none';
  wc[cmd]();
  return 'contents';
}
