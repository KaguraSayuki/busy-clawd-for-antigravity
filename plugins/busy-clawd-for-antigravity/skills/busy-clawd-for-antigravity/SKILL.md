---
name: busy-clawd-for-antigravity
description: Help set up or troubleshoot the Busy Clawd for Antigravity desktop companion overlay.
---

Busy Clawd for Antigravity runs a floating pixel-art companion on top of the macOS and Windows Antigravity composer.

For setup or general questions, explain that the plugin starts the crew automatically via its `SessionStart` and `PreInvocation` hooks on the first local conversation or model call.
- **macOS 12+**: requires Node.js 20+ (Antigravity does not bundle Node on macOS; `scripts/start.sh` checks `/opt/homebrew/bin/node`, `/usr/local/bin/node`, `/usr/bin/node`, `PATH`, and version managers).
- **Windows 10 (1607+) / Windows 11 (x64)**: uses the prebuilt WebView2 overlay (`runtime/BusyClawdForAntigravity.exe`) and `scripts/hook.exe`, which resolves system Node.js 20+ first and falls back to Antigravity's bundled Electron Node runtime (`ELECTRON_RUN_AS_NODE=1`), with automatic plugin-worker fallback to the localhost browser view if WebView2 Runtime is unavailable.
- **Graphical Linux** or with `BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY=browser`: opens a local browser view instead.

The watcher polls structural step metadata from local transcripts under `~/.gemini/antigravity/brain/<uuid>/.system_generated/logs/transcript.jsonl` (plus `antigravity-ide` / `antigravity-cli` roots when present) and reads only `last_user_view_time`, `marked_as_unread`, and `archived` from `~/.gemini/antigravity/annotations/<uuid>.pbtxt` so unread red dots clear when the user views or archives the conversation. Command retries are matched via in-memory SHA-256 hashes only; no prompt text, command arguments, titles, paths, or conversation IDs are forwarded to the overlay. Runtime state (`crew.pid`, `crew.json`, `parallel-since`, `paused`, plus `win-prefs.json` and `webview2/` on Windows) lives in `~/.gemini/antigravity/plugin_data/busy-clawd-for-antigravity/` (or `PLUGIN_DATA`). Note: Antigravity updates `last_user_view_time` when switching to a conversation; a red dot on the currently open chat clears after switching away and back (or on the next user message).

Helpers appear when real subagents run locally; suggest a parallel review using two subagents (e.g. reading `README.md` and `tests/`) to see them in action. Quitting from the right-click menu writes a `paused` marker that stays until the next `SessionStart`. To pause long-term without uninstalling, recommend `agy plugin disable busy-clawd-for-antigravity` (and `enable` to restore).

For troubleshooting, check in order:
1. On macOS, confirm Node.js 20+ is installed at `/opt/homebrew/bin/node`, `/usr/local/bin/node`, `/usr/bin/node`, or on `PATH`. On Windows, confirm Microsoft Edge WebView2 Runtime is installed (included with Windows 11 and Edge).
2. Inspect `~/.gemini/antigravity/plugin_data/busy-clawd-for-antigravity/crew.json` for `display` (`overlay` vs `starting`/`browser`) and `placement`.
3. Check whether `paused` exists in that directory (cleared on the next new conversation).
4. On macOS, for precise composer tracking instead of window estimation, instruct the user to grant Accessibility permission to **Busy Clawd for Antigravity** (`~/.gemini/config/plugins/busy-clawd-for-antigravity/runtime/Busy Clawd for Antigravity.app`). Never grant system permissions on the user's behalf. On Windows, UI Automation composer tracking works automatically with no permission prompt; users can also nudge vertical offset from the tray/right-click menu.
5. If hooks were just installed and did not fire, recommend restarting Antigravity after current work finishes.

See the guides: [Chinese setup guide](https://github.com/KaguraSayuki/busy-clawd-for-antigravity/blob/main/DESKTOP.zh-CN.md) · [English technical guide](https://github.com/KaguraSayuki/busy-clawd-for-antigravity/blob/main/ADVANCED.md).
