#!/bin/bash
# Run the app's self-test on a talk folder (it shows no window), let it exercise the talk and
# draw its own web contents to PNGs, quit. Exits 1 if any check failed. Without a display (CI, a
# server) it runs under xvfb-run. A beat-format talk opens through the sidecar and also gets the
# round trips on temp copies. Checks are in <out-dir>/result.txt; see src/main/selftest/.
#   bash scripts/selftest.sh <talk-folder> [out-dir]
set -euo pipefail
cd "$(dirname "$0")/.."
TALK="$(cd "$1" && pwd)"; OUT="${2:-build/selftest}"
rm -rf "$OUT"; mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
npx electron-vite build >/dev/null
# The same --ozone-platform the packaged launcher would add (packaging/launcher.sh).
RUN=(node_modules/.bin/electron . $(sh packaging/launcher.sh --print-ozone-flag))
# The SUID sandbox helper is not set up in a checkout; CI containers have no user namespaces.
[ "${CI:-}" = true ] && RUN+=(--no-sandbox)
if [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
  RUN=(xvfb-run -a -s "-screen 0 1920x1080x24" "${RUN[@]}")
fi
# Presets the self-test saves go to a scratch library, never the user's.
LIB="$(mktemp -d)"; trap 'rm -rf "$LIB"' EXIT
SAGE_OPEN="$TALK" SAGE_SELFTEST="$OUT" SAGE_PRESET_LIBRARY="$LIB" "${RUN[@]}" || true
ls "$OUT"
cat "$OUT/result.txt"
! grep -q '^FAIL' "$OUT/result.txt"
