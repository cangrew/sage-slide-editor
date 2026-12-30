import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { JsonFileStore, SettingKey, settingsStore } from '../src/main/platform/settings.ts';

let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });
const temp = () => (dir = mkdtempSync(join(tmpdir(), 'sage-settings-')));

describe('JsonFileStore', () => {
  it('persists values under the Mac key names and reads them back', () => {
    const file = join(temp(), 'nested', 'settings.json');
    const a = new JsonFileStore(file);
    a.set(SettingKey.claudeModel, 'claude-opus-5-5');
    a.set(SettingKey.packageOfferDismissed, ['/t']);
    a.remove('missing');
    const b = new JsonFileStore(file);
    expect(b.get('claude.model')).toBe('claude-opus-5-5');
    expect(b.get('talkPackageOfferDismissed.v1')).toEqual(['/t']);
    b.remove(SettingKey.claudeModel);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ 'talkPackageOfferDismissed.v1': ['/t'] });
  });

  it('reads a corrupt or non-object file as empty', () => {
    const file = join(temp(), 'settings.json');
    writeFileSync(file, '{not json');
    expect(new JsonFileStore(file).get('x')).toBeUndefined();
    writeFileSync(file, '[1,2]');
    expect(new JsonFileStore(file).get('0')).toBeUndefined();
  });

  it('reports a failed write instead of throwing', () => {
    // The parent is a regular file, so the write fails at once (ENOTDIR) on every system.
    // A path under /proc made Node's recursive mkdir loop forever on some runners.
    const blocker = join(temp(), 'not-a-folder');
    writeFileSync(blocker, '');
    const errors: string[] = [];
    const store = new JsonFileStore(join(blocker, 'settings.json'), (e) => errors.push(e.message));
    store.set('a', 1);
    expect(store.get('a')).toBe(1);
    expect(errors.length).toBe(1);
  });

  it('the self-test gets a store that writes nothing', () => {
    const file = join(temp(), 'settings.json');
    settingsStore(file, true).set('a', 1);
    expect(() => readFileSync(file)).toThrow();
  });
});
