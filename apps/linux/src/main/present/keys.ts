// The presenting keys (Presentation.swift handleKey), read from Electron's before-input-event in
// the audience, presenter and mirror web contents. Pure, so it is unit-tested.
import { presenterKeyForDOMKey, type PresenterKey } from '@sage/app-core/presenter';

/** The parts of Electron's Input this reads. */
export interface KeyInput {
  type: string;
  key: string;
  code: string;
  control: boolean;
  alt: boolean;
  meta: boolean;
}

/** CmdOrCtrl+Alt+` brings the other window to the front when both share a display (the Mac's Cmd+`). */
export type PresentingKey = PresenterKey | 'toggleFront';

export function presentingKey(input: KeyInput): PresentingKey | undefined {
  if (input.type !== 'keyDown') return undefined;
  if ((input.control || input.meta) && input.alt && (input.code === 'Backquote' || input.key === '`')) return 'toggleFront';
  // Any Ctrl, Alt or Meta: the key is not ours (menu shortcuts pass through).
  if (input.control || input.alt || input.meta) return undefined;
  return presenterKeyForDOMKey(input.key);
}
