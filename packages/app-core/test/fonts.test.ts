import { describe, expect, it, vi } from 'vitest';
import { ErrorCode } from '../src/sidecar-protocol.ts';
import { SidecarError } from '../src/sidecar-client.ts';
import {
  FONT_CATEGORIES, FontEmbedder, FontPickerModel, describeEditError, fontFallbackFor, fontWeightsFor,
} from '../src/fonts.ts';
import { fontInfo, type ThemeService } from '../src/theme-protocol.ts';
import { FakeEdits, FakeThemeService } from './support/fake-theme-service.ts';

const remote = (code: number, message: string) => new SidecarError({ kind: 'remote', error: { code, message } });

describe('FontEmbedder', () => {
  it('searches, embeds undoably, and lists embedded fonts', async () => {
    const fake = new FakeThemeService();
    const edits = new FakeEdits();
    const embedder = new FontEmbedder(fake, edits);
    expect((await embedder.search('inter')).map((f) => f.family)).toEqual(['Inter']);
    expect(fake.calls).toEqual(['search inter']);
    const r = await embedder.embed('lora', { family: 'Lora', weights: [400] });
    expect(r.fontFamily).toBe('Lora, Georgia, "Times New Roman", serif');
    expect(edits.undoTitle).toBe('Undo Add Font “Lora”');
    expect((await embedder.embedded()).map((f) => f.family)).toEqual(['Lora']);
    fake.fail = { code: -32031, message: 'Lora has no latin 100 normal' };
    await expect(embedder.embed('lora', { weights: [100] })).rejects.toBeInstanceOf(SidecarError);
    expect(edits.lastError).toBe('Lora has no latin 100 normal');
    expect(edits.undoStack).toEqual(['Add Font “Lora”']);
  });

  it('titles an embed by id and works without an edit session', async () => {
    const fake = new FakeThemeService();
    const edits = new FakeEdits();
    await new FontEmbedder(fake, edits).embed('lora');
    expect(edits.undoTitle).toBe('Undo Add Font lora');
    const bare = await new FontEmbedder(fake).embed('lora', { styles: ['normal'] });
    expect(bare.family).toBe('Lora');
    expect(fake.calls.at(-1)).toBe('add lora []');
  });

  it('chooses weights per role from what the family has', () => {
    const body = fontInfo({ id: 'a', family: 'A', category: 'sans-serif', weights: [400, 700] });
    expect(fontWeightsFor('body', body)).toEqual([400, 700]);
    const lora = fontInfo({ id: 'lora', family: 'Lora', category: 'serif', weights: [400, 500, 600, 700] });
    expect(fontWeightsFor('display', lora)).toEqual([600, 700]);
    expect(fontWeightsFor('display', lora, 500)).toEqual([400, 500]);
    expect(fontWeightsFor('mono', lora)).toEqual([400, 600]);
    const light = fontInfo({ id: 'x', family: 'X Mono', category: 'monospace', weights: [300] });
    expect(fontWeightsFor('mono', light)).toEqual([300]);
    const odd = fontInfo({ id: 'y', family: 'Y', category: 'display', weights: [900, 200] });
    expect(fontWeightsFor('display', odd)).toEqual([900]);
    expect(fontWeightsFor('body', fontInfo({ id: 'z', family: 'Z', category: 'serif', weights: [] }))).toEqual([400]);
  });

  it('gives each catalog category a CSS fallback list', () => {
    expect(fontFallbackFor('serif')).toBe('Georgia, "Times New Roman", serif');
    expect(fontFallbackFor('monospace')).toBe('Menlo, ui-monospace, monospace');
    expect(fontFallbackFor('handwriting')).toBe('cursive');
    expect(fontFallbackFor('sans-serif')).toBe('system-ui, -apple-system, sans-serif');
    expect(fontFallbackFor('display')).toBe('system-ui, -apple-system, sans-serif');
  });
});

describe('describeEditError', () => {
  it('words remote and local failures', () => {
    expect(describeEditError(remote(ErrorCode.editFailed, 'no such id'))).toBe('Cannot edit: no such id');
    expect(describeEditError(remote(-32031, 'Lora has no latin 100'))).toBe('Lora has no latin 100');
    expect(describeEditError(new Error('boom'))).toBe('boom');
    expect(describeEditError('text')).toBe('text');
  });
});

describe('FontPickerModel', () => {
  it('searches the catalog and publishes results', async () => {
    const fake = new FakeThemeService();
    const picker = new FontPickerModel(() => fake);
    const seen: number[] = [];
    const off = picker.subscribe(() => seen.push(picker.state.results.length));
    await picker.run('', undefined);
    expect(picker.state.results.map((f) => f.id)).toEqual(['lora', 'inter', 'jetbrains-mono']);
    expect(picker.state.searching).toBe(false);
    expect(picker.state.error).toBeUndefined();
    await picker.run('lo', undefined);
    expect(picker.state.results).toHaveLength(3); // the query is still empty: this search is stale, results kept
    picker.setQuery('lo');
    await picker.run('lo', undefined);
    expect(picker.state.results.map((f) => f.id)).toEqual(['lora']);
    off();
    const count = seen.length;
    picker.setQuery('lor');
    expect(seen).toHaveLength(count); // no listener after unsubscribe
    expect(FONT_CATEGORIES).toContain('serif');
    picker.dispose();
  });

  it('debounces typing, searches category changes at once, and starts immediately', async () => {
    vi.useFakeTimers();
    try {
      const fake = new FakeThemeService();
      const picker = new FontPickerModel(() => fake, { debounceMs: 200 });
      picker.setQuery('l');
      picker.setQuery('lo');
      await vi.advanceTimersByTimeAsync(199);
      expect(fake.calls).toEqual([]);
      await vi.advanceTimersByTimeAsync(2);
      expect(fake.calls).toEqual(['search lo']);
      expect(picker.state.results.map((f) => f.id)).toEqual(['lora']);
      picker.setQuery('lo'); // unchanged: no new search
      picker.setCategory('serif');
      await vi.advanceTimersByTimeAsync(0);
      expect(fake.calls).toEqual(['search lo', 'search lo']);
      picker.setCategory('serif');
      picker.setCategory(undefined);
      picker.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(fake.calls).toHaveLength(3);
      picker.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports no talk, an offline catalog and failures', async () => {
    let service: ThemeService | undefined;
    const fake = new FakeThemeService();
    const picker = new FontPickerModel(() => service);
    await picker.run('', undefined);
    expect(picker.state.error).toBe('Open a talk to search Google Fonts.');
    service = fake;
    fake.catalogSource = 'stale';
    await picker.run('', undefined);
    expect(picker.state.error).toBe('Offline: showing the cached catalog.');
    fake.catalogSource = 'cache';
    await picker.run('', undefined);
    expect(picker.state.error).toBeUndefined();
    fake.searchFonts = async () => { throw remote(-32031, 'network down'); };
    await picker.run('', undefined);
    expect(picker.state.error).toBe('network down');
    expect(picker.state.searching).toBe(false);
  });
});

describe('the edit runner seam', () => {
  it('is satisfied by the real EditSession', async () => {
    const { EditSession } = await import('../src/edit-session.ts');
    const runner: import('../src/fonts.ts').OtherEditRunner = new EditSession();
    expect(typeof runner.performOther).toBe('function');
  });
});
