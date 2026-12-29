#!/bin/sh
# SAGE Talk launcher. In the packages this script is the sage-talk executable (electron-builder's
# afterPack hook, scripts/after-pack.cjs, renames Electron to sage-talk.bin beside it).
#
# Wayland gives an app no say over which output a window lands on, and the audience film must go
# on a chosen display, so a Wayland session runs the app under XWayland. Electron picks its
# platform from the session before any app code runs, so the switch has to be on the real command
# line: app.commandLine.appendSwitch() is too late (the browser stays on Wayland while the GPU
# process goes to X11 and crashes). SAGE_OZONE=wayland, or an explicit --ozone-platform, opts out.
#
#   launcher.sh [args...]           run sage-talk.bin (next to this script) with the flag
#   launcher.sh --print-ozone-flag  print the flag, or nothing (used by `pnpm dev`)

ozone_flag() {
  for arg in "$@"; do
    case "$arg" in --ozone-platform|--ozone-platform=*) return 0 ;; esac
  done
  [ "$SAGE_OZONE" = wayland ] && return 0
  # XWayland is only usable when it is running (DISPLAY set); otherwise stay on Wayland.
  [ -n "$DISPLAY" ] || return 0
  if [ -n "$WAYLAND_DISPLAY" ] || [ "$XDG_SESSION_TYPE" = wayland ]; then
    echo --ozone-platform=x11
  fi
}

if [ "$1" = --print-ozone-flag ]; then
  ozone_flag
  exit 0
fi

here=$(dirname "$(readlink -f "$0")")
flag=$(ozone_flag "$@")
if [ -n "$flag" ]; then
  exec "$here/sage-talk.bin" "$flag" "$@"
fi
exec "$here/sage-talk.bin" "$@"
