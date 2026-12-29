// The film bridge (FilmView.swift's shimJS and bridgeJS). Every film (canvas, thumbnails,
// audience, presenter mirror) runs with this preload, which:
//  - gives the page `window.sageHost.post`, which canvas.js and the scripts below use instead of
//    the Mac's webkit.messageHandlers;
//  - at document start, replaces BroadcastChannel with a relay that hands every message to the
//    main process, so two films never talk to each other directly (the app relays talk-sync);
//  - once the engine has booted and its fonts are loaded, reports holds, notes, chapters and
//    duration ('ready'), after switching off the engine's own in-page editor.
import { contextBridge, ipcRenderer } from 'electron';
import { FILM_CHANNEL } from '../shared/film.ts';

contextBridge.exposeInMainWorld('sageHost', {
  post(message: unknown): void {
    // Only plain data crosses: drop anything structured clone cannot copy.
    try { ipcRenderer.send(FILM_CHANNEL, JSON.parse(JSON.stringify(message ?? null))); } catch { /* not JSON */ }
  },
});

contextBridge.executeInMainWorld({
  func: () => {
    const w = window as unknown as { sageHost: { post(m: unknown): void }; BroadcastChannel: unknown; T?: any };
    const post = (m: unknown) => { try { w.sageHost.post(m); } catch { /* no host */ } };
    class RelayChannel {
      readonly name: string;
      onmessage: ((e: { data: unknown }) => void) | null = null;
      constructor(name: string) { this.name = String(name); }
      postMessage(data: unknown) { post({ kind: 'bc', name: this.name, data: data ?? null }); }
      close() {}
      addEventListener() {}
      removeEventListener() {}
    }
    w.BroadcastChannel = RelayChannel;

    const POLL_MS = 25, MAX_TRIES = 200;
    const watch = () => {
      let tries = 0;
      const wait = setInterval(() => {
        const T = w.T;
        if (!T && ++tries < MAX_TRIES) return;
        clearInterval(wait);
        if (!T) return;
        try { if (T.editor?.on) T.editor.exit(); } catch { /* old engine */ }
        Object.defineProperty(T, 'editor', { get: () => null, set: () => {}, configurable: true });
        const report = () => post({
          kind: 'ready', t: T.t, duration: T.duration,
          holds: T.cps.map((c: any) => ({ at: c.at, label: c.label || '', backup: !!c.backup, notes: c.notes || '', id: c.id || '' })),
          chapters: (T.chapters || []).map((c: any, i: number) => ({ id: c.id || `chapter${i + 1}`, label: c.label || '', at: c.at, dark: !!c.dark })),
        });
        (document.fonts ? document.fonts.ready : Promise.resolve()).then(report, report);
      }, POLL_MS);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true });
    else watch();
  },
});
