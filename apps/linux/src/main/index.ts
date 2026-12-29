// SAGE Talk for Linux: the main process. It owns all app state (like the Mac app's
// TalkWindowModel), the sidecar, and every film; windows only render state and send commands.
import { mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, session, type WebContents } from 'electron';
import { declareFilmScheme, denyPermissions, FilmRoots, guardFilmSession, serveFilms } from './films/film-protocol.ts';
import { App } from './app.ts';
import { MISSING_XWAYLAND_WARNING, missingXWaylandFlag } from './platform/ozone.ts';
import { FILM_PARTITION } from './window.ts';

// XWayland on Wayland sessions is chosen by packaging/launcher.sh, before Electron starts; by now
// it is too late to switch (platform/ozone.ts), so only say what a direct launch loses.
if (missingXWaylandFlag(process.env, process.argv, process.platform)) {
  process.stderr.write(`${MISSING_XWAYLAND_WARNING}\n`);
}
app.setName('SAGE Talk');
declareFilmScheme();

// A self-test is self-contained: its own settings folder, and no single-instance lock, so it can
// run beside the user's app or other self-tests (CI runs several).
const SELF_TEST = process.env['SAGE_SELFTEST'] || undefined;
if (SELF_TEST) app.setPath('userData', mkdtempSync(join(tmpdir(), 'sage-selftest-userdata-')));

/** A path from the command line; file managers pass file:// URIs (the desktop entry's %U). */
export function argPath(arg: string): string {
  if (!arg.startsWith('file:')) return arg;
  try { return fileURLToPath(arg); } catch { return arg; }
}

/** The talk to open: SAGE_OPEN, else the first argument that is not a flag. */
export function talkFromArgs(argv: readonly string[], env: NodeJS.ProcessEnv): string | undefined {
  if (env['SAGE_OPEN']) return env['SAGE_OPEN'];
  const args = argv.slice(app.isPackaged ? 1 : 2);
  const found = args.find((a) => !a.startsWith('-') && a !== '.');
  return found === undefined ? undefined : argPath(found);
}

const log = (text: string) => { process.stderr.write(text.endsWith('\n') ? text : `${text}\n`); };

if (!SELF_TEST && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let main: App | undefined;
  app.on('second-instance', (_e, argv) => {
    const path = talkFromArgs(argv, {});
    main?.focus();
    if (path) void main?.openPath(path);
  });

  void app.whenReady().then(() => {
    // Films read only talk folders (and each only its own); the app windows read the folders
    // the app registers for them (thumbnails, material previews, theme fonts) and talk folders.
    const roots = new FilmRoots('t');
    const appRoots = new FilmRoots('a');
    const film = session.fromPartition(FILM_PARTITION);
    serveFilms(film, roots);
    guardFilmSession(film, roots);
    serveFilms(session.defaultSession, appRoots);
    denyPermissions(session.defaultSession);
    const dev = !app.isPackaged && process.env['ELECTRON_RENDERER_URL'];
    main = new App({
      roots,
      appRoots,
      home: homedir(),
      env: process.env,
      userData: app.getPath('userData'),
      resources: app.isPackaged ? process.resourcesPath : undefined,
      executable: process.execPath,
      paths: {
        preloadDir: join(import.meta.dirname, '../preload'),
        rendererUrl: dev || undefined,
        rendererFile: join(import.meta.dirname, '../renderer/index.html'),
      },
      log,
      selfTest: SELF_TEST,
    });
    main.onTalkWindowClosed = () => app.quit();
    main.onSelfTestDone = (failures) => { void main?.shutdown().finally(() => app.exit(failures ? 1 : 0)); };
    main.start(talkFromArgs(process.argv, process.env));
  });

  let quitting = false;
  app.on('before-quit', (e) => {
    if (quitting || !main) return;
    e.preventDefault();
    quitting = true;
    void main.shutdown().finally(() => app.exit(0));
  });
  app.on('window-all-closed', () => app.quit());
  app.on('web-contents-created', (_e, wc: WebContents) => {
    // Nothing the app hosts may open a new window by itself.
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}
