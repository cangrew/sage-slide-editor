// Serves films from `sage-film://<id>/<path>`: the Linux counterpart of WKWebView's
// loadFileURL(_:allowingReadAccessTo:). Each open talk gets its own host id, hence its own
// origin and storage (so edit.js's localStorage draft of one talk never leaks into another),
// and a request may only read files inside that talk's folder. Nothing is cached: a reload
// after a rebuild always gets the new build.
import { pathToFileURL } from 'node:url';
import { net, protocol, webContents, type Session } from 'electron';
import { FILM_SCHEME } from '../../shared/film.ts';
import { filmRequestAllowed, resolveFilmFile, type FilmRoots } from './film-roots.ts';

export { FilmRoots } from './film-roots.ts';

/** Call before app 'ready' (Electron requires privileged schemes to be declared early). */
export function declareFilmScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: FILM_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: false } },
  ]);
}

/** Answers sage-film:// requests in `session` from the registered roots. */
export function serveFilms(session: Session, roots: FilmRoots): void {
  session.protocol.handle(FILM_SCHEME, async (request) => {
    const file = resolveFilmFile(roots, request.url);
    if (!file) return new Response('Not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(file).href);
    const headers = new Headers(res.headers);
    headers.set('Cache-Control', 'no-store');
    return new Response(res.body, { status: res.status, headers });
  });
}

/**
 * The film partition's guards: inside a film, every sage-film:// request must stay in the folder
 * its page came from (WKWebView's per-view allowingReadAccessTo), and films get no permissions at
 * all (camera, microphone, location, notifications, devices: Electron grants them by default).
 */
export function guardFilmSession(session: Session, roots: FilmRoots): void {
  session.webRequest.onBeforeRequest({ urls: [`${FILM_SCHEME}://*/*`] }, (details, callback) => {
    const wc = details.webContentsId === undefined ? undefined : webContents.fromId(details.webContentsId);
    const page = wc && !wc.isDestroyed() ? wc.getURL() : undefined;
    callback({ cancel: !filmRequestAllowed(roots, details.url, details.resourceType === 'mainFrame', page) });
  });
  denyPermissions(session);
}

/** No permission requests or checks pass (the app's own windows need none either). */
export function denyPermissions(session: Session): void {
  session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);
}
