#!/bin/bash
# Stage what the packaged app carries next to Electron (resources/, docs/packaging.md "Linux"):
#   build/resources/node/bin/node          the pinned official Node.js runtime (sidecar, talkc)
#   build/resources/sidecar/               the esbuild bundle of the sidecar, the engine, the
#                                          plugin (skill symlinks resolved), bin/talkc, the
#                                          Agent SDK with its native claude binary, playwright-core,
#                                          manifest.json (marks the bundle)
#   build/resources/canvas.js              the canvas editing overlay
# Downloads, into build/cache (gitignored), only the pinned Node.js tarball from nodejs.org,
# checked against both the SHA-256 pinned below and the release's SHASUMS256.txt. Everything
# else comes from this checkout's pnpm install.
#
#   bash scripts/stage-resources.sh [x64|arm64]
set -euo pipefail
cd "$(dirname "$0")/.."
LINUX="$PWD"
REPO="$(cd ../.. && pwd)"
ARCH="${1:-$(uname -m | sed -e 's/x86_64/x64/' -e 's/aarch64/arm64/')}"

NODE_VERSION=24.22.2
case "$ARCH" in
  x64)   NODE_SHA256=48cc0e21e048790e54c0cf5749c2725005313d652651c40b7a21feb9697aaf75 ;;
  arm64) NODE_SHA256=eb187837a2230d4047161ac0be008584e16b46f726e9c9490ee35dc6b17d9ba8 ;;
  *) echo "stage-resources.sh: unsupported arch $ARCH" >&2; exit 2 ;;
esac
NODE_DIST="node-v${NODE_VERSION}-linux-${ARCH}"
CACHE="$LINUX/build/cache"
RES="$LINUX/build/resources"
SIDE="$RES/sidecar"

step() { printf '\n== %s\n' "$*" >&2; }
die() { echo "stage-resources.sh: $*" >&2; exit 1; }

DESCRIBE="$(git -C "$REPO" describe --tags --always --dirty)"

step "Node $NODE_VERSION ($ARCH)"
mkdir -p "$CACHE/node"
TARBALL="$CACHE/node/$NODE_DIST.tar.xz"
SUMS="$CACHE/node/SHASUMS256-v$NODE_VERSION.txt"
[ -f "$SUMS" ] || curl -fsSL -o "$SUMS" "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt"
if [ ! -f "$TARBALL" ]; then
  curl -fsSL -o "$TARBALL.part" "https://nodejs.org/dist/v$NODE_VERSION/$NODE_DIST.tar.xz"
  mv "$TARBALL.part" "$TARBALL"
fi
GOT="$(sha256sum "$TARBALL" | cut -d' ' -f1)"
LISTED="$(grep " $NODE_DIST.tar.xz\$" "$SUMS" | cut -d' ' -f1)"
[ "$GOT" = "$NODE_SHA256" ] || { rm -f "$TARBALL"; die "Node tarball checksum $GOT != pinned $NODE_SHA256 (deleted; run again)"; }
[ "$GOT" = "$LISTED" ] || die "Node tarball checksum $GOT is not the one in SHASUMS256.txt ($LISTED)"
echo "sha256 ok: $GOT" >&2
NODE_X="$CACHE/node/$NODE_DIST"
[ -x "$NODE_X/bin/node" ] || tar -xJf "$TARBALL" -C "$CACHE/node" "$NODE_DIST/bin/node" "$NODE_DIST/LICENSE"
# Running the bundler with this Node only works on the matching architecture.
NODE_RUN="$NODE_X/bin/node"; "$NODE_RUN" --version >/dev/null 2>&1 || NODE_RUN="$(command -v node)"

rm -rf "$RES"
mkdir -p "$RES/node/bin" "$SIDE/bin" "$SIDE/node_modules"
cp "$NODE_X/bin/node" "$RES/node/bin/node"
cp "$NODE_X/LICENSE" "$RES/node/LICENSE"
strip --strip-unneeded "$RES/node/bin/node" 2>/dev/null || true

step "Sidecar bundle (esbuild)"
(cd "$REPO/packages/sidecar" && "$NODE_RUN" scripts/bundle.ts "$SIDE") >&2

resolve() { (cd "$1" && "$NODE_RUN" -e 'console.log(require.resolve(process.argv[1]))' "$2"); }
SDK_PKG="@anthropic-ai/claude-agent-sdk-linux-$ARCH"
SDK_DIR="$(dirname "$(resolve "$REPO/packages/sidecar" @anthropic-ai/claude-agent-sdk)")"
SDK_BIN_DIR="$(dirname "$(resolve "$SDK_DIR" "$SDK_PKG/package.json")")" || die "$SDK_PKG is not installed (pnpm install on a linux-$ARCH machine)"
PW_DIR="$(dirname "$(resolve "$REPO/packages/render" playwright/package.json)")"
PWC_DIR="$(dirname "$(resolve "$PW_DIR" playwright-core/package.json)")"
mkdir -p "$SIDE/node_modules/@anthropic-ai/claude-agent-sdk" "$SIDE/node_modules/$SDK_PKG"
for f in sdk.mjs package.json LICENSE.md README.md; do cp "$SDK_DIR/$f" "$SIDE/node_modules/@anthropic-ai/claude-agent-sdk/"; done
cp -R "$SDK_BIN_DIR/." "$SIDE/node_modules/$SDK_PKG/"
chmod +x "$SIDE/node_modules/$SDK_PKG/claude"
cp -R "$PWC_DIR" "$SIDE/node_modules/playwright-core"
rm -rf "$SIDE/node_modules/playwright-core/types"

cp -R "$REPO/packages/engine/src" "$SIDE/engine"
cp "$REPO/packages/engine/src/canvas.js" "$RES/canvas.js"
cp -RL "$REPO/packages/sidecar/plugin" "$SIDE/plugin"
rm -rf "$SIDE/plugin/skills/academic-talk-film/evals" "$SIDE/plugin/skills/lecture-slide-film/evals"
find "$SIDE/plugin" -type l | grep -q . && die "symlinks left in the plugin"

cat > "$SIDE/bin/talkc" <<'SH'
#!/bin/sh
# talkc from SAGE Talk: the app's own Node running the bundled @sage/core CLI. The sidecar puts
# this folder first on Claude's PATH.
here="$(cd "$(dirname "$0")/.." && pwd -P)"
exec "$here/../node/bin/node" "$here/dist/talkc.mjs" "$@"
SH
chmod +x "$SIDE/bin/talkc"

SDK_VERSION="$("$NODE_RUN" -p 'require(process.argv[1]).version' "$SDK_DIR/package.json")"
PW_VERSION="$("$NODE_RUN" -p 'require(process.argv[1]).version' "$PWC_DIR/package.json")"
CHROMIUM_REV="$("$NODE_RUN" -p 'require(process.argv[1]).browsers.find((b) => b.name === "chromium-headless-shell").revision' "$PWC_DIR/browsers.json")"
"$NODE_RUN" -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({
  format: "sage-sidecar/1", version: process.argv[2], node: process.argv[3], agentSdk: process.argv[4],
  playwright: process.argv[5], chromiumRevision: process.argv[6] }, null, 2) + "\n")' \
  "$SIDE/manifest.json" "$DESCRIBE" "v$NODE_VERSION" "$SDK_VERSION" "$PW_VERSION" "$CHROMIUM_REV"

# Nothing staged may point back into this checkout.
grep -rlF "$REPO" "$RES" --exclude=LICENSE* 2>/dev/null | grep -v '\.map$' | head -5 | grep . && die "staged files mention the checkout path"
du -sh "$RES" "$SIDE/node_modules/$SDK_PKG/claude" "$RES/node" >&2
echo "$RES"
