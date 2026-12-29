#!/bin/bash
# Build the Linux packages, self-contained (they run without this repository):
#   dist/SAGE-Talk-<version>-<arch>.AppImage, dist/sage-talk-linux_<version>_<arch>.deb,
#   dist/SAGE-Talk-<version>-<arch>.tar.gz, and dist/linux-unpacked/ (what all three contain).
#   bash scripts/package.sh [x64|arm64] [targets...]     default: the machine's arch, all targets
set -euo pipefail
cd "$(dirname "$0")/.."
ARCH="${1:-$(uname -m | sed -e 's/x86_64/x64/' -e 's/aarch64/arm64/')}"
shift || true
TARGETS=("$@"); [ ${#TARGETS[@]} -gt 0 ] || TARGETS=(AppImage deb tar.gz)
REPO="$(cd ../.. && pwd)"
step() { printf '\n== %s\n' "$*" >&2; }

DESCRIBE="$(git -C "$REPO" describe --tags --always --dirty)"
if [[ "$DESCRIBE" =~ ^v?([0-9]+\.[0-9]+\.[0-9]+) ]]; then VERSION="${BASH_REMATCH[1]}"; else VERSION="0.6.0"; fi

bash scripts/stage-resources.sh "$ARCH" >/dev/null
step "Icons"
node scripts/make-icons.mjs >&2
step "Electron app (electron-vite)"
npx electron-vite build >&2
step "electron-builder ${TARGETS[*]} ($ARCH, $VERSION)"
rm -rf dist
npx electron-builder --linux "${TARGETS[@]}" "--$ARCH" -c.extraMetadata.version="$VERSION" >&2
ls -la dist >&2
echo "$PWD/dist"
