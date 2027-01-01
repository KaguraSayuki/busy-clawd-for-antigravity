#!/bin/sh
# Fast, synchronous hook launcher for Busy Clawd for Antigravity.
# Never read stdin (may include user prompt) and always print "{}" to stdout.
set -u

mode="${1:-prompt}"
data="${PLUGIN_DATA:-$HOME/.gemini/antigravity/plugin_data/busy-clawd-for-antigravity}"

if [ "$mode" = "prompt" ]; then
  if [ -e "$data/paused" ]; then
    printf '{}\n'
    exit 0
  fi
  if [ -r "$data/crew.pid" ]; then
    pid=$(cat "$data/crew.pid" 2>/dev/null || true)
    case "$pid" in
      ''|*[!0-9]*) ;;
      *)
        if kill -0 "$pid" 2>/dev/null; then
          printf '{}\n'
          exit 0
        fi
        ;;
    esac
  fi
fi

node=""
for candidate in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node; do
  if [ -x "$candidate" ]; then
    node="$candidate"
    break
  fi
done
if [ -z "$node" ]; then
  node=$(command -v node 2>/dev/null || true)
fi

if [ -n "$node" ]; then
  unset NODE_OPTIONS NODE_PATH
  root="${PLUGIN_ROOT:-.}"
  "$node" "$root/runtime/live.mjs" "$mode" </dev/null >/dev/null 2>&1 || true
fi

printf '{}\n'
exit 0
