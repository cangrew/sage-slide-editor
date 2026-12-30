// The talk controller against a real sidecar (development mode, this repository) on a
// temporary copy of fixtures/issta26, plus the paths that need no sidecar.
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { memoryStore } from '@sage/app-core/platform';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { appDirs } from '../src/main/platform/app-dirs.ts';
import { SidecarHost } from '../src/main/sidecar/sidecar-host.ts';
import { describeDiagnostics, TalkController, type Desktop, type OpenedFilm, type TalkHooks } from '../src/main/talk/talk-controller.ts';

const REPO = resolve(import.meta.dirname, '../../..');
const until = async (f: () => boolean, ms = 20_000) => {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); }
};

let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

function setup(desktop: Partial<Desktop> = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'sage-talkctl-')));
  const env = { ...process.env, SAGE_REPO: REPO, SAGE_WATCH_DEBOUNCE_MS: '50' };
  const locator = { environment: env, home: base };
  const store = new Store<AppState>(initialState);
  const settings = memoryStore();
  const sidecar = new SidecarHost({ locator, dirs: appDirs({}, base, 'linux'), log: () => {} });
  const events: string[] = [];
  const films: OpenedFilm[] = [];
  const hooks: TalkHooks = {
    opened: (_t, f) => { events.push('opened'); films.push(f); },
    closed: () => events.push('closed'),
    rebuilt: (b) => events.push(`rebuilt:${b.trigger}`),
    buildFailed: (b) => events.push(`failed:${b.trigger}`),
    changedExternally: (c) => events.push(`changed:${c.source}:${c.paths.join(',')}`),
  };
  const confirms: string[] = [];
  const ctl = new TalkController({
    store, settings, sidecar, locator, hooks: [hooks],
    desktop: {
      chooseTalk: async () => undefined, chooseNewTalk: async () => undefined,
      confirm: async (m) => { confirms.push(m); return true; }, reveal: () => {}, ...desktop,
    },
  });
  cleanup.push(() => rmSync(base, { recursive: true, force: true }), () => sidecar.shutdown());
  const copy = (name = 'ISSTA.talk') => { const p = join(base, name); cpSync(join(REPO, 'fixtures/issta26'), p, { recursive: true }); return p; };
  return { base, store, settings, sidecar, ctl, events, films, confirms, copy };
}

describe('describeDiagnostics', () => {
  it('names the first error, its file and how many more', () => {
    expect(describeDiagnostics([])).toBe('The build failed.');
    expect(describeDiagnostics([
      { severity: 'warning', code: 'w', message: 'meh' },
      { severity: 'error', code: 'e', message: 'bad beat', file: 'beats/a.js' },
      { severity: 'error', code: 'e', message: 'worse' },
    ])).toBe('Build failed: bad beat [beats/a.js] (+1 more)');
  });
});

describe('TalkController', () => {
  it('opens a beat-format talk through the sidecar, then reports rebuilds and external edits', async () => {
    const t = setup();
    const talk = t.copy();
    await t.ctl.open(talk);
    const s = t.store.state;
    expect(s.document.talk).toMatchObject({ root: talk, name: 'ISSTA', kind: 'beatFormat', isPackage: true });
    expect(s.document.holds.length).toBeGreaterThan(50);
    expect(s.document.holds[0]).toMatchObject({ index: 1, chapter: expect.any(String), beat: expect.stringContaining('.') });
    expect(s.status).toMatch(/^Built in \d+ ms$/);
    expect(s.error).toBeNull();
    expect(s.sidecar).toEqual({ mode: 'development', running: true });
    expect(t.films).toEqual([{ path: join(talk, 'build/index.html'), root: talk, readOnly: false }]);
    expect(s.document.offerPackage).toBe(false); // already a .talk package

    writeFileSync(join(talk, 'theme.css'), readFileSync(join(talk, 'theme.css'), 'utf8') + '\n/* outside */\n');
    await until(() => t.events.some((e) => e.startsWith('rebuilt:')));
    expect(t.events).toContain('changed:external:theme.css');
    expect(t.store.state.status).toMatch(/^Rebuilt in \d+ ms$/);
  });

  it('reports a failed rebuild in the banner and keeps the holds', async () => {
    const t = setup();
    const talk = t.copy();
    await t.ctl.open(talk);
    const holds = t.store.state.document.holds.length;
    writeFileSync(join(talk, 'talk.json'), '{ broken');
    await until(() => t.store.state.status === 'Build failed');
    expect(t.store.state.error).toMatch(/^Build failed: /);
    expect(t.store.state.document.holds.length).toBe(holds);
    expect(t.events).toContain('failed:change');
  });

  it('opens a legacy deck read-only without a sidecar', async () => {
    const t = setup();
    await t.ctl.open(join(REPO, 'fixtures/issta26-original'));
    expect(t.store.state.document.talk?.kind).toBe('legacy');
    expect(t.store.state.status).toBe('Legacy deck, read-only');
    expect(t.films[0]?.readOnly).toBe(true);
    expect(t.sidecar.running).toBe(false);
  });

  it('a folder that is not a talk shows an error and keeps nothing open', async () => {
    const t = setup();
    await t.ctl.open(t.base);
    expect(t.store.state.error).toMatch(/is not a talk folder/);
    expect(t.store.state.document.talk).toBeNull();
  });

  it('a newer open wins over a slower earlier one', async () => {
    const t = setup();
    const a = t.copy('A.talk');
    const legacy = join(REPO, 'fixtures/issta26-original');
    const first = t.ctl.open(a);
    await t.ctl.open(legacy);
    await first;
    expect(t.store.state.document.talk?.kind).toBe('legacy');
    expect(t.films.map((f) => f.readOnly)).toEqual([true]);
  });

  it('offers to make a plain folder a package, remembers Not Now, and converts', async () => {
    const t = setup();
    const plain = t.copy('plain-talk');
    mkdirSync(join(t.base, 'repo'));
    await t.ctl.open(plain);
    expect(t.store.state.document.offerPackage).toBe(true);
    t.ctl.dismissPackageOffer();
    expect(t.store.state.document.offerPackage).toBe(false);
    expect(t.settings.get('talkPackageOfferDismissed.v1')).toEqual([plain]);
    await t.ctl.convertToPackage();
    expect(t.confirms).toEqual(['Convert this talk to a .talk package?']);
    expect(existsSync(join(t.base, 'plain-talk.talk/talk.json'))).toBe(true);
    expect(t.store.state.document.talk).toMatchObject({ name: 'plain-talk', isPackage: true });
    expect(t.events.filter((e) => e === 'closed').length).toBeGreaterThanOrEqual(1);
  });

  it('File > New Talk copies the starter into a .talk package and opens it', async () => {
    const t = setup({ chooseNewTalk: async () => join(t0.base, 'Brand New') });
    const t0 = t;
    await t.ctl.newDialog();
    expect(t.store.state.error).toBeNull();
    expect(t.store.state.document.talk).toMatchObject({ name: 'Brand New', isPackage: true });
    expect(JSON.parse(readFileSync(join(t.base, 'Brand New.talk/talk.json'), 'utf8')).title).toBe('Brand New');
  });

  it('close clears the document and the sidecar talk', async () => {
    const t = setup();
    await t.ctl.open(t.copy());
    await t.ctl.close();
    expect(t.store.state.document.talk).toBeNull();
    expect(t.events.at(-1)).toBe('closed');
  });
});
