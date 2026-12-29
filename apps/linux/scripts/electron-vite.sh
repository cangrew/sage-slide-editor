#!/bin/sh
# `pnpm dev` / `pnpm start`: electron-vite with the --ozone-platform packaging/launcher.sh would add.
#   sh scripts/electron-vite.sh <dev|preview> [electron-vite options] [-- electron args]
# Everything after electron-vite's `--` goes to Electron, so the flag joins the user's Electron
# args there instead of swallowing the electron-vite options that pnpm appends after the script.
set -e
cd "$(dirname "$0")/.."
cmd=$1
shift
flag=$(sh packaging/launcher.sh --print-ozone-flag)

# Split "$@" at the first `--`: before it stays in "$@", after it is saved (quoted) in $rest.
rest=
seen=
n=$#
while [ "$n" -gt 0 ]; do
  arg=$1
  shift
  n=$((n - 1))
  if [ -z "$seen" ] && [ "$arg" = -- ]; then
    seen=1
  elif [ -n "$seen" ]; then
    rest="$rest '$(printf '%s' "$arg" | sed "s/'/'\\\\''/g")'"
  else
    set -- "$@" "$arg"
  fi
done

eval "set -- \"\$@\" -- $flag $rest"
exec electron-vite "$cmd" "$@"
