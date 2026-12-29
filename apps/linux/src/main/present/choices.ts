// The remembered display choices (present.audienceDisplay / present.presenterDisplay), as the Mac
// app keeps them in UserDefaults. Values read back are validated: a bad one counts as Automatic.
import type { DisplayChoice } from '@sage/app-core/display-assignment';
import type { KeyValueStore } from '@sage/app-core/platform';
import { displayChoiceSchema } from '../../shared/commands/present.ts';
import type { DisplayRole } from './displays.ts';

export const CHOICE_KEYS: Readonly<Record<DisplayRole, string>> = {
  audience: 'present.audienceDisplay',
  presenter: 'present.presenterDisplay',
};

export function recallChoice(store: KeyValueStore, role: DisplayRole): DisplayChoice | undefined {
  const parsed = displayChoiceSchema.safeParse(store.get(CHOICE_KEYS[role]));
  return parsed.success ? { id: parsed.data.id, name: parsed.data.name } : undefined;
}

export function rememberChoice(store: KeyValueStore, role: DisplayRole, choice: DisplayChoice | undefined): void {
  if (choice) store.set(CHOICE_KEYS[role], { id: choice.id, name: choice.name });
  else store.remove(CHOICE_KEYS[role]);
}
