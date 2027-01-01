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
if [ "${BUSY_CLAWD_SYSTEM_NODES+set}" = "set" ]; then
  for candidate in $BUSY_CLAWD_SYSTEM_NODES; do
    if [ -x "$candidate" ]; then
      node="$candidate"
      break
    fi
  done
else
  for candidate in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node; do
    if [ -x "$candidate" ]; then
      node="$candidate"
      break
    fi
  done
fi
if [ -z "$node" ]; then
  node=$(command -v node 2>/dev/null || true)
fi
if [ -z "$node" ]; then
  for candidate in \
    "$HOME/.volta/bin/node" \
    "$HOME/.fnm/current/bin/node" \
    "$HOME/.local/share/fnm/aliases/default/bin/node" \
    "$HOME/Library/Application Support/fnm/aliases/default/bin/node" \
    "$HOME/.local/share/mise/shims/node" \
    "$HOME/.asdf/shims/node"; do
    if [ -x "$candidate" ]; then
      node="$candidate"
      break
    fi
  done
fi
if [ -z "$node" ]; then
  nvm_dir="${NVM_DIR:-$HOME/.nvm}"
  if [ -r "$nvm_dir/alias/default" ]; then
    def=$(tr -d ' \t\r\n' < "$nvm_dir/alias/default" 2>/dev/null || true)
    case "$def" in
      ''|*[!/a-zA-Z0-9._-]*) ;;
      v2[0-9]*|v[3-9][0-9]*)
        for candidate in "$nvm_dir/versions/node/$def/bin/node" "$nvm_dir/versions/node/${def}."*/bin/node; do
          [ -x "$candidate" ] && node="$candidate"
        done
        ;;
      2[0-9]*|[3-9][0-9]*)
        for candidate in "$nvm_dir/versions/node/v$def/bin/node" "$nvm_dir/versions/node/v${def}."*/bin/node; do
          [ -x "$candidate" ] && node="$candidate"
        done
        ;;
    esac
  fi
  if [ -z "$node" ]; then
    for candidate in "$nvm_dir"/versions/node/v2[0-9].*/bin/node "$nvm_dir"/versions/node/v[3-9][0-9].*/bin/node; do
      [ -x "$candidate" ] && node="$candidate"
    done
  fi
fi

if [ -n "$node" ]; then
  unset NODE_OPTIONS NODE_PATH
  root="${PLUGIN_ROOT:-.}"
  "$node" "$root/runtime/live.mjs" "$mode" </dev/null >/dev/null 2>&1 || true
fi

printf '{}\n'
exit 0
