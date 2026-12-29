// Which display server the app runs on. packaging/launcher.sh decides (it is the packaged
// executable, and `pnpm dev` asks it for the flag); this is the same rule, used to notice a launch
// that bypassed it. Electron fixes its platform before main runs, so the app cannot correct a
// wrong choice itself: app.commandLine.appendSwitch('ozone-platform') at this point only moves the
// GPU process, which then crashes drawing into Wayland windows.

/** True when a Wayland session started the app without the XWayland switch the launcher adds. */
export function missingXWaylandFlag(
  env: NodeJS.ProcessEnv,
  argv: readonly string[],
  platform: NodeJS.Platform,
): boolean {
  if (platform !== 'linux') return false;
  if (argv.some((a) => a === '--ozone-platform' || a.startsWith('--ozone-platform='))) return false;
  if (env['SAGE_OZONE'] === 'wayland') return false;
  if (!env['DISPLAY']) return false;
  return Boolean(env['WAYLAND_DISPLAY']) || env['XDG_SESSION_TYPE'] === 'wayland';
}

export const MISSING_XWAYLAND_WARNING =
  'warning: started on Wayland without --ozone-platform=x11, so the audience window cannot be put '
  + 'on a chosen display. Start SAGE Talk through its launcher (the sage-talk command, or `pnpm dev`), '
  + 'or set SAGE_OZONE=wayland to silence this.';
