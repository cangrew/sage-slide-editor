#!/bin/bash
# Packaging smoke test (docs/packaging.md "Linux"): the packaged app with this repository out of
# the way.
#
#   bash scripts/package.sh && bash scripts/package-smoke.sh [dist/SAGE-Talk-<v>-<arch>.AppImage]
#
# Extracts the AppImage (no FUSE needed) and a temp copy of fixtures/issta26 into a fresh temp
# folder, then runs everything from there with a clean environment (no SAGE_REPO, SAGE_NODE or
# NODE_*; PATH with no node on it; cwd the temp folder), so nothing can reach the checkout:
#   1. no file in the app mentions the repository's path; the packaged sidecar answers
#      presets.list with the built-in presets; the desktop entry and the MIME types validate; the
#      deb carries them and the icons
#   2. the app in SAGE_SELFTEST mode (under xvfb-run when there is no display): the sidecar starts
#      from the bundle (expected mode: bundled) and every self-test check passes
#   3. talkc, found on the PATH the sidecar gives Claude (resources/sidecar/bin first): publish
#      writes the public file, byte-identical to the repository's talkc output; and shoot renders
#      a frame with the bundled Playwright, unless no render browser is installed
# Exits 1 on any failure. Results in <tmp>/out (kept; the path is printed).
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="$(cd ../.. && pwd)"
IMAGE="${1:-$(ls dist/SAGE-Talk-*.AppImage 2>/dev/null | head -1)}"
[ -f "$IMAGE" ] || { echo "no AppImage; run scripts/package.sh first" >&2; exit 1; }
IMAGE="$(cd "$(dirname "$IMAGE")" && pwd)/$(basename "$IMAGE")"
DEB="$(ls dist/*.deb 2>/dev/null | head -1 || true)"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/sage-smoke.XXXXXX")"
trap 'rm -rf "$WORK/squashfs-root" "$WORK/reference" "$WORK/deb"' EXIT
OUT="$WORK/out"
mkdir -p "$OUT"
(cd "$WORK" && "$IMAGE" --appimage-extract >/dev/null)
APP="$WORK/squashfs-root"
RES="$APP/resources"
SIDE="$RES/sidecar"
rsync -a --exclude build --exclude .sage "$REPO/fixtures/issta26/" "$WORK/issta26/"
cp "$REPO/tests/claude/caption-frame.ndjson" "$WORK/caption-frame.ndjson"
rsync -a --exclude build --exclude .sage "$REPO/fixtures/issta26/" "$WORK/reference/"
node "$REPO/packages/core/src/cli.ts" publish "$WORK/reference" issta26 >/dev/null

FAILS=0
pass() { echo "PASS $*" | tee -a "$OUT/smoke.txt"; }
fail() { echo "FAIL $*" | tee -a "$OUT/smoke.txt"; FAILS=$((FAILS + 1)); }
check() { local what="$1"; shift; if "$@"; then pass "$what"; else fail "$what"; fi; }

# What a desktop launch gives the app, and nothing else.
CLEAN=(env -i HOME="$HOME" USER="$USER" LOGNAME="${LOGNAME:-$USER}" SHELL=/bin/sh TMPDIR="${TMPDIR:-/tmp}"
       PATH=/usr/bin:/bin LANG="${LANG:-C.UTF-8}" XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}")
cd "$WORK"

# ---- 1. the package itself ----------------------------------------------------------------
if grep -rlF "$REPO" "$RES" --exclude='*.map' >"$OUT/repo-mentions.txt" 2>/dev/null; then
  fail "no file in the app mentions $REPO (see repo-mentions.txt)"
else
  pass "no file in the app mentions the repository's path"
fi
check "no baked repository path (sage-repo-path, sage-node-path)" test ! -e "$RES/sage-repo-path" -a ! -e "$RES/sage-node-path"
# Many distributions install node in /usr/bin, so a node on the clean PATH is allowed; what
# matters is that the app never uses it (checked below: the sidecar must run bundled).
if "${CLEAN[@]}" /bin/sh -c 'command -v node >/dev/null'; then
  echo "NOTE a system node is on the clean PATH; the app must still use its own" | tee -a "$OUT/smoke.txt"
fi
check "the bundled node runs ($("$RES/node/bin/node" --version 2>/dev/null))" "$RES/node/bin/node" -e 0
check "the sidecar bundle is marked (manifest.json)" grep -q '"format": "sage-sidecar/1"' "$SIDE/manifest.json"
# The packaged sidecar, run by the bundled node, answers presets.list with the built-in presets.
# Its raw response line goes to presets-list.log, so an error reply is kept for diagnosis.
LIST_PRESETS='const p = require("child_process").spawn(process.execPath, [process.argv[1]], { stdio: ["pipe", "pipe", "inherit"] });
let out = ""; const t = setTimeout(() => { p.kill("SIGKILL"); process.exit(1); }, 20000);
p.stdout.on("data", (c) => { out += c; if (!out.includes("\n")) return;
  clearTimeout(t); p.kill("SIGKILL"); const line = out.split("\n")[0]; console.error(line);
  const msg = JSON.parse(line); if (!msg.result) { console.error("no result:", JSON.stringify(msg.error)); process.exit(2); }
  console.log(msg.result.presets.filter((x) => x.scope === "builtin").map((x) => x.id).join("\n")); });
p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "presets.list" }) + "\n");'
"${CLEAN[@]}" "$RES/node/bin/node" -e "$LIST_PRESETS" "$SIDE/dist/main.mjs" >"$OUT/presets-list.txt" 2>"$OUT/presets-list.log" || true
for ID in fly-in fade-out path-arc; do
  check "the packaged sidecar's presets.list has the built-in preset $ID" grep -qx "$ID" "$OUT/presets-list.txt"
done
check "the claude binary is executable" sh -c "test -x '$SIDE'/node_modules/@anthropic-ai/claude-agent-sdk-linux-*/claude"
DESKTOP="$(ls "$APP"/*.desktop | head -1)"
check "the desktop entry validates" desktop-file-validate "$DESKTOP"
check "the desktop entry claims .talk, .talktheme and folders" grep -q '^MimeType=application/x-sage-talk;application/x-sage-talktheme;inode/directory;' "$DESKTOP"
check "the MIME types are well formed" xmllint --noout "$RES/mime/io.sagelab.talk.xml"
check "the MIME types make .talk and .talktheme folders" sh -c "grep -q 'glob pattern=\"\\*.talk\"' '$RES/mime/io.sagelab.talk.xml' && grep -c 'sub-class-of type=\"inode/directory\"' '$RES/mime/io.sagelab.talk.xml' | grep -q 2"
if [ -n "$DEB" ]; then
  mkdir -p "$WORK/deb" && dpkg-deb -x "$REPO/apps/linux/$DEB" "$WORK/deb"
  check "the deb installs the desktop entry" test -f "$WORK/deb/usr/share/applications/sage-talk.desktop"
  check "the deb carries the document icons" test -f "$WORK/deb/opt/SAGE Talk/resources/icons/mime/application-x-sage-talk-256.png"
  check "the deb's AppArmor profile covers Electron (sage-talk.bin)" grep -q '"/opt/SAGE Talk/sage-talk.bin"' "$WORK/deb/opt/SAGE Talk/resources/apparmor-profile"
  check "the deb registers the MIME types after install" sh -c "dpkg-deb -e '$REPO/apps/linux/$DEB' '$WORK/deb/DEBIAN' && grep -q io.sagelab.talk.xml '$WORK/deb/DEBIAN/postinst'"
fi

check "sage-talk is the launcher script" sh -c "head -1 '$APP/sage-talk' | grep -q '^#!/bin/sh'"
check "Electron sits beside it as sage-talk.bin" sh -c "test -x '$APP/sage-talk.bin' && head -c4 '$APP/sage-talk.bin' | grep -q ELF"
check "the launcher asks for XWayland on Wayland" sh -c "test \"\$(env -i WAYLAND_DISPLAY=wayland-0 DISPLAY=:0 '$APP/sage-talk' --print-ozone-flag)\" = --ozone-platform=x11"

# ---- 2. the app, self-test mode -----------------------------------------------------------
RUN=("$APP/sage-talk")
[ "${CI:-}" = true ] && RUN+=(--no-sandbox)
# A private X server: the self-test shows no windows, and the clean environment has no X auth.
if command -v xvfb-run >/dev/null; then
  RUN=(xvfb-run -a -s "-screen 0 1920x1080x24" "${RUN[@]}")
else
  CLEAN+=(DISPLAY="${DISPLAY:-}" XAUTHORITY="${XAUTHORITY:-}")
fi
APP_EXIT=0
"${CLEAN[@]}" SAGE_OPEN="$WORK/issta26" SAGE_SELFTEST="$OUT/selftest" SAGE_SELFTEST_EXPECT_MODE=bundled \
  SAGE_SELFTEST_CLAUDE_TRACE="$WORK/caption-frame.ndjson" timeout 600 "${RUN[@]}" >"$OUT/app.log" 2>&1 || APP_EXIT=$?
check "the app ran its self-test and quit (exit $APP_EXIT)" test "$APP_EXIT" -eq 0 -a -f "$OUT/selftest/result.txt"
RESULT="$OUT/selftest/result.txt"
touch "$RESULT"
check "no self-test check failed ($(grep -c '^PASS' "$RESULT") passed)" sh -c "! grep -q '^FAIL' '$RESULT' && grep -q '^PASS' '$RESULT'"
check "the talk sidecar started from the bundle" grep -q 'info: ready (protocol 1, node v[0-9.]*, bundled' "$OUT/app.log"
check "no sidecar ran from a checkout" sh -c "! grep -q 'info: ready (protocol 1, node v[0-9.]*, development' '$OUT/app.log'"
check "the talk built and opened" grep -q '^PASS talk opened and the engine booted' "$RESULT"

# ---- 3. talkc through the sidecar's PATH --------------------------------------------------
TALKC_ENV=("${CLEAN[@]}" PATH="$SIDE/bin:/usr/bin:/bin")
FOUND="$("${TALKC_ENV[@]}" /bin/sh -c 'command -v talkc' || true)"
check "talkc on that PATH is the app's shim ($FOUND)" test "$FOUND" = "$SIDE/bin/talkc"
if "${TALKC_ENV[@]}" talkc publish "$WORK/issta26" issta26 >"$OUT/publish.log" 2>&1; then
  pass "talkc publish (bundled) exited 0: $(tail -1 "$OUT/publish.log")"
else
  fail "talkc publish (bundled): $(tail -3 "$OUT/publish.log")"
fi
check "the public file is byte-identical to the repository's talkc output" \
  cmp -s "$WORK/issta26/build/public/issta26.html" "$WORK/reference/build/public/issta26.html"
BROWSER="missing"
[ -f "$OUT/selftest/onboarding.txt" ] && BROWSER="$(sed -nE 's/^browser (chrome|installed|missing)( .*)?$/\1/p' "$OUT/selftest/onboarding.txt")"
if [ "$BROWSER" = missing ] || [ -z "$BROWSER" ]; then
  echo "SKIP talkc shoot: no render browser installed (the app offers the download)" | tee -a "$OUT/smoke.txt"
elif "${TALKC_ENV[@]}" talkc shoot "$WORK/issta26" --times 5 --out "$OUT/shots" >"$OUT/shoot.log" 2>&1 && ls "$OUT/shots"/*.png >/dev/null 2>&1; then
  pass "talkc shoot rendered a frame with the bundled Playwright in $BROWSER"
else
  fail "talkc shoot: $(tail -3 "$OUT/shoot.log")"
fi

echo
echo "results: $OUT ($FAILS failed)"
[ "$FAILS" -eq 0 ]
