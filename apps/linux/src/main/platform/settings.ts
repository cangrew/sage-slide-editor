// Persistent settings (the Mac app's UserDefaults) as one JSON file in Electron's userData
// folder. Keys keep the Mac names (claude.model, site.personal.repo, ...). Writes are atomic
// (temp file + rename) so a crash never leaves a half-written file; a corrupt file reads as empty.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { memoryStore, type KeyValueStore } from '@sage/app-core/platform';

export const SETTINGS_FILE = 'settings.json';

/** The Mac app's UserDefaults keys, kept so a settings file reads the same on both. */
export const SettingKey = {
  claudeModel: 'claude.model',
  personalRepo: 'site.personal.repo',
  labRepo: 'site.lab.repo',
  onboardingCompleted: 'onboardingCompleted.v1',
  exportDirectory: 'export.directory',
  audienceDisplay: 'present.audienceDisplay',
  presenterDisplay: 'present.presenterDisplay',
  packageOfferDismissed: 'talkPackageOfferDismissed.v1',
} as const;

function readJson(file: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export class JsonFileStore implements KeyValueStore {
  private data: Record<string, unknown>;

  constructor(private readonly file: string, private readonly onError: (e: Error) => void = () => {}) {
    this.data = readJson(file);
  }

  get(key: string): unknown {
    return this.data[key];
  }

  set(key: string, value: unknown): void {
    this.data = { ...this.data, [key]: value };
    this.save();
  }

  remove(key: string): void {
    if (!(key in this.data)) return;
    this.data = Object.fromEntries(Object.entries(this.data).filter(([k]) => k !== key));
    this.save();
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp-${process.pid}`;
      writeFileSync(tmp, JSON.stringify(this.data, null, 2) + '\n');
      renameSync(tmp, this.file);
    } catch (e) {
      this.onError(e instanceof Error ? e : new Error(String(e)));
    }
  }
}

/** The self-test keeps nothing between runs (the Mac app used a private UserDefaults suite). */
export function settingsStore(file: string, ephemeral: boolean, onError?: (e: Error) => void): KeyValueStore {
  return ephemeral ? memoryStore() : new JsonFileStore(file, onError);
}
