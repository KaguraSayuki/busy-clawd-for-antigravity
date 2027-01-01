---
name: busy-clawd-for-antigravity
description: Help set up or troubleshoot the Busy Clawd for Antigravity desktop companion overlay.
---

Busy Clawd for Antigravity runs a floating pixel-art companion on top of the macOS Antigravity composer.

## How it works

- The plugin's `SessionStart` and `PreInvocation` hooks automatically start the background watcher on the first conversation or model call.
- It requires macOS 12+ and Node.js 20+ (e.g. Homebrew `/opt/homebrew/bin/node`). On graphical Linux (or when `BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY=browser` is set), it falls back to a local browser view.
- The watcher reads only structural step metadata from local Antigravity conversation transcripts under `~/.gemini/antigravity/brain/` (plus `antigravity-ide` / `antigravity-cli` if present). It never forwards prompt text, tool arguments, paths, or conversation IDs to the renderer.
- Parallel conversations each get their own desk; finished conversations keep a red unread dot until the next prompt or 30 minutes elapse. Active subagents appear as up to five helpers.

## Right-click menu & Permissions

- Right-click the companion to change size, pin to the current conversation, open Wardrobe / Crews / Schedule settings, toggle parallel desks, or quit.
- For precise composer alignment, users can optionally grant Accessibility permission to **Busy Clawd for Antigravity** (via the right-click menu or System Settings → Privacy & Security → Accessibility). Never grant system permissions on the user's behalf.
- Quitting creates a `paused` marker in `PLUGIN_DATA` so the companion stays closed for the rest of the session; starting a new conversation (`SessionStart`) clears `paused` and restarts it automatically.

## Troubleshooting

1. Verify `node` (v20+) is installed at `/opt/homebrew/bin/node`, `/usr/local/bin/node`, or on `PATH`.
2. Check `$HOME/.gemini/antigravity/plugin_data/busy-clawd-for-antigravity/crew.json` for `display`, `act`, and `placement`, or whether `paused` exists.
3. If the companion sits at an estimated position instead of tracking the composer exactly, grant Accessibility permission to **Busy Clawd for Antigravity**.
4. Because Antigravity appends transcript steps as they complete, long model generations display `ponder`/`think` until the step finishes.
