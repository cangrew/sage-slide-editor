// A fake sidecar for themes (port of FakeThemeService in ThemesModelTests.swift): records calls,
// writes theme.json for save/extract, returns an inverse for apply and fonts.add. Also a minimal
// OtherEditRunner that keeps an undo stack like EditSession.performOther.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { EditResult } from '../../src/edit-protocol.ts';
import { describeEditError, type OtherEditRunner } from '../../src/fonts.ts';
import { readTheme, writeTheme } from '../../src/theme-library.ts';
import { fontInfo, type FontInfo, type ThemeService } from '../../src/theme-protocol.ts';
import { SidecarError } from '../../src/sidecar-client.ts';
import type { RPCError } from '../../src/rpc.ts';
import { repoRoot } from './fixtures.ts';

export const builtinsDir = join(repoRoot, 'skill/academic-talk-film/assets/themes');

export const fakeEdit = (tag: string): EditResult => ({
  inverse: { patches: [{ file: 'theme.css', range: [0, 1], newText: tag }], digests: { 'theme.css': 'b'.repeat(64) } },
  changed: ['theme.css'],
  ok: true,
  diagnostics: [],
});

const base = (p: string) => p.split('/').at(-1)!;

export class FakeThemeService implements ThemeService {
  calls: string[] = [];
  fail: RPCError | undefined;
  readonly catalog: FontInfo[] = [
    fontInfo({ id: 'lora', family: 'Lora', category: 'serif', weights: [400, 500, 600, 700], styles: ['italic', 'normal'] }),
    fontInfo({ id: 'inter', family: 'Inter', category: 'sans-serif', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900] }),
    fontInfo({ id: 'jetbrains-mono', family: 'JetBrains Mono', category: 'monospace', weights: [100, 200, 300, 400, 500, 600, 700, 800] }),
  ];
  catalogSource: 'cache' | 'network' | 'stale' = 'cache';

  private check(): void {
    if (this.fail) throw new SidecarError({ kind: 'remote', error: this.fail });
  }

  async validateTheme() {
    this.calls.push('validate');
    return { ok: true, problems: [], missingFonts: [] };
  }
  async saveTheme(p: { path: string; theme: import('../../src/theme-protocol.ts').Theme }) {
    this.calls.push(`save ${base(p.path)}`);
    this.check();
    mkdirSync(p.path, { recursive: true });
    writeTheme(p.theme, p.path);
    return { path: p.path, theme: p.theme, fonts: [] };
  }
  async applyTheme(p: { path: string }) {
    this.calls.push(`apply ${base(p.path)}`);
    this.check();
    return { theme: readTheme(p.path), fonts: [], edit: fakeEdit(`theme-${this.calls.length}`) };
  }
  async extractTheme(p: { path?: string; id?: string; name?: string }) {
    this.calls.push(`extract ${p.name ?? '-'}`);
    const theme = { ...readTheme(join(builtinsDir, 'sage.talktheme')), id: p.id ?? 'x', name: p.name ?? 'X' };
    if (p.path !== undefined) {
      mkdirSync(p.path, { recursive: true });
      writeTheme(theme, p.path);
    }
    return { theme, fonts: [], ...(p.path !== undefined ? { path: p.path } : {}) };
  }
  async searchFonts(p: { query: string; category?: string }) {
    this.calls.push(`search ${p.query}`);
    const q = p.query.toLowerCase();
    const fonts = this.catalog.filter((f) => (q === '' || f.family.toLowerCase().includes(q)) && (p.category === undefined || f.category === p.category));
    return { fonts, catalog: this.catalogSource };
  }
  async addFont(p: { id: string; weights?: number[] }) {
    this.calls.push(`add ${p.id} [${(p.weights ?? []).join(', ')}]`);
    this.check();
    return {
      family: 'Lora', fontFamily: 'Lora, Georgia, "Times New Roman", serif',
      files: ['assets/fonts/lora-latin-400-normal.woff2'], edit: fakeEdit('font'),
    };
  }
  async listFonts() {
    return { fonts: [{ family: 'Lora', id: 'lora', subset: 'latin', weights: [400], styles: ['normal'], files: [] }] };
  }
}

/** Keeps undo and redo titles like EditSession (the real one is a separate module). */
export class FakeEdits implements OtherEditRunner {
  undoStack: string[] = [];
  redoStack: string[] = [];
  lastError: string | undefined;
  get undoTitle(): string { const t = this.undoStack.at(-1); return t ? `Undo ${t}` : 'Undo'; }
  get redoTitle(): string { const t = this.redoStack.at(-1); return t ? `Redo ${t}` : 'Redo'; }

  async performOther<R>(title: string, work: () => Promise<R>, edit: (r: R) => EditResult): Promise<R> {
    try {
      const r = await work();
      if (edit(r).inverse.patches.length > 0) {
        this.undoStack = [...this.undoStack, title];
        this.redoStack = [];
      }
      this.lastError = undefined;
      return r;
    } catch (e) {
      this.lastError = describeEditError(e);
      throw e;
    }
  }

  undo(): void {
    const t = this.undoStack.at(-1);
    if (t === undefined) return;
    this.undoStack = this.undoStack.slice(0, -1);
    this.redoStack = [...this.redoStack, t];
  }
}
