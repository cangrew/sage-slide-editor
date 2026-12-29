# SAGE Talk for Linux

The Electron app: the same features as the macOS app (apps/mac), on the same sidecar, engine and
skill. The Swift sources are its specification; `packages/app-core` is a tested TypeScript port of
the Mac app's models (SageTalkCore), which this app uses unchanged.

## How it fits together

- **Main process (`src/main`) owns the state**, like the Mac app's `TalkWindowModel`: an immutable
  `Store<AppState>` pushed to every window, the sidecar (`sidecar/sidecar-host.ts`, app-core's
  supervisor), the open talk (`talk/`), the canvas and editing (`canvas/`), and one folder per
  feature (`thumbs/`, `claude/`, `themes/`, `publish/`, `present/`), each with `install.ts` (command
  handlers, talk hooks) and `menu.ts`.
- **Commands**: the renderer sends typed commands (`src/shared/commands/<feature>.ts`), validated
  with zod at the IPC boundary; only the app's own windows may send them.
- **Films** (canvas, thumbnails, audience, presenter mirror) are web contents driven by `FilmHost`
  (`films/film-host.ts`): load with retries, seek, render, coalesced scrubbing, async calls with
  named arguments (callAsyncJavaScript), snapshots. They load `sage-film://<id>/build/index.html`,
  served from the talk folder only (`films/film-roots.ts`), with no caching and one origin per talk.
  The film preload (`src/preload/film.ts`) replaces the Mac WKWebView user scripts: a
  BroadcastChannel relay, the `ready` report, and `window.sageHost.post` for canvas.js.
- **Renderer (`src/renderer`)**: React, one app routed by `?view=` (talk, themes, settings,
  presenter).

## Running

```sh
pnpm install                                     # from the repository root
pnpm --filter sage-talk-linux dev                # development, sidecar from this checkout
SAGE_LOG=debug pnpm --filter sage-talk-linux start   # the built app, with state and film logging
bash scripts/selftest.sh /path/to/copy/of/ISSTA.talk [out-dir]
bash scripts/package.sh [x64|arm64] [AppImage deb tar.gz dir] && bash scripts/package-smoke.sh
```

Environment: `SAGE_OPEN` (talk to open), `SAGE_SELFTEST` (self-test output folder),
`SAGE_SELFTEST_EXPECT_MODE`, `SAGE_SELFTEST_CLAUDE_TRACE`, `SAGE_REPO`, `SAGE_NODE`,
`SAGE_LOG=debug`, `SAGE_OZONE=wayland` (run on Wayland natively instead of XWayland).

## Differences from the Mac app

- `.talk` packages are folders: the open dialog picks folders, and the desktop entry offers
  "Open with SAGE Talk" for any folder. Converting a folder to a package only renames it.
- Ctrl replaces ⌘ (and holding Ctrl while dragging turns snapping off), Alt replaces ⌥, and
  Ctrl+Alt+\` switches between the film and the presenter when they share a display.
- Quick Look is replaced by an in-app preview of materials (images, PDF, text).
- Theme font presets use Linux fonts (system-ui, DejaVu Sans Mono) where the Mac used SF fonts.
