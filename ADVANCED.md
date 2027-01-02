# Busy Clawd for Antigravity — Technical & Development Guide

Chinese setup guide: [DESKTOP.zh-CN.md](DESKTOP.zh-CN.md) · Overview: [README.md](README.md)

## Install, Update & Uninstall

**Requirements:**
- **macOS 12+** and **Node.js 20+** (e.g. `brew install node`; macOS Antigravity does not bundle Node). The repository ships a prebuilt universal (`arm64` + `x86_64`) macOS app bundle, so Xcode is not required for installation.
- **Windows 10 (1607+) / Windows 11 (x64)** with **Microsoft Edge WebView2 Runtime** (preinstalled on Windows 11 / Edge). The repository ships a prebuilt native WebView2 transparent overlay (`BusyClawdForAntigravity.exe`) and fast hook launcher (`hook.exe`) that prefers system Node.js 20+ and falls back to Antigravity's bundled Electron Node runtime (`ELECTRON_RUN_AS_NODE=1`), so neither Visual Studio nor a separate Node.js install is required. If WebView2 is unavailable, the plugin worker automatically falls back to the localhost browser view (in the standalone CLI, set `BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY=browser` explicitly).

```sh
git clone https://github.com/KaguraSayuki/busy-clawd-for-antigravity
cd busy-clawd-for-antigravity
agy plugin install ./plugins/busy-clawd-for-antigravity
```

`agy plugin install` copies the plugin from a local directory into `~/.gemini/config/plugins/busy-clawd-for-antigravity`. Verify with `agy plugin list`. Start a new conversation to trigger the hooks (restart Antigravity once if newly installed hooks are not picked up immediately).

- **Update:** Quit the overlay from its right-click menu, then run:
  ```sh
  git pull
  agy plugin uninstall busy-clawd-for-antigravity
  agy plugin install ./plugins/busy-clawd-for-antigravity
  ```
- **Disable / Enable:**
  ```sh
  agy plugin disable busy-clawd-for-antigravity
  agy plugin enable busy-clawd-for-antigravity
  ```
- **Uninstall:** Quit the overlay, then run `agy plugin uninstall busy-clawd-for-antigravity`.

## How It Works

1. **Lifecycle Hooks (`plugins/busy-clawd-for-antigravity/hooks.json`):**
   - `SessionStart` and `PreInvocation` use a single cross-platform polyglot command (`set a=' & scripts\hook.exe <mode> & exit /b & '; exec /bin/sh ./scripts/start.sh <mode>`), invoked with the plugin root as working directory under `cmd /c` (Windows) or `/bin/sh -c` (macOS/Linux).
   - On macOS/Linux (`sh -c`), `set` consumes the single-quoted Windows branch as a no-op and `exec`s `/bin/sh ./scripts/start.sh` (fast shell path checking `paused` and `crew.pid`, Node lookup across Homebrew/system/`PATH`/Volta/fnm/mise/asdf/NVM).
   - On Windows (`cmd /c`), `scripts\hook.exe` runs directly (fast native launcher checking `paused` and `crew.pid`, spawning the detached Node worker with `CREATE_BREAKAWAY_FROM_JOB` and `bInheritHandles=false`, resolving `BUSY_CLAWD_NODE`, system Node.js 20+ across `Program Files`/`PATH`/Volta/fnm/mise/NVM, and falling back to Antigravity's `ELECTRON_RUN_AS_NODE=1`) and `exit /b` terminates before the Unix branch.
   - Hooks never read stdin (which contains the user's prompt) and always emit `{}` on stdout to satisfy Antigravity's strict protojson parser.

2. **Transcript Watcher (`src/events.ts`, `src/plugin.ts`):**
   - Polls local Antigravity transcripts every ~350 ms (directory scan every ~1.75 s) across `~/.gemini/antigravity/brain`, `~/.gemini/antigravity-ide/brain`, and `~/.gemini/antigravity-cli/brain` (or only `$ANTIGRAVITY_HOME/brain` when `ANTIGRAVITY_HOME` is set).
   - Tracks at most 48 recent `<uuid>/.system_generated/logs/transcript.jsonl` files, reading bounded 512 KiB tails without following symlinks. On cold startup, scans up to 12 hours back and checks only the last 64 KiB for `"schedule"` to recover active timed sleeps.
   - Streams anonymous `Doing` JSON frames to the native host over a private single-use Unix domain socket at `/private/tmp/busy-clawd-for-antigravity.XXXXXX/crew` on macOS or over anonymous stdin/stdout pipes on Windows (no TCP listener in overlay mode).
   - On graphical Linux, when `BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY=browser` is set, or when the Windows plugin worker cannot initialize WebView2 before readiness, serves a localhost browser view (`127.0.0.1` random port + random UUID path prefix).
   - Exits automatically after 30 minutes with no active/unread desks and no active sleep timer.

3. **Native Hosts:**
   - **macOS (`native/BusyClawdForAntigravity.swift`, `native/Composer.swift`)**: Accessory (`LSUIElement`) transparent `NSPanel` + `WKWebView` targeting `com.google.antigravity` and `com.google.GeminiMacOS` (`Gemini.app`), using `AXManualAccessibility` for optional real-time composer bounds.
   - **Windows (`native-win/Program.cs`, `native-win/Composer.cs`, `native-win/Hook.cs`, `native-win/app.manifest`)**: Per-Monitor DPI v2 transparent `WS_EX_LAYERED` + DWM glass (`DwmExtendFrameIntoClientArea(-1)`) WinForms + Microsoft Edge WebView2 overlay targeting `Antigravity.exe` / `Gemini.exe`. Bridges `window.webkit.messageHandlers.busy` to WebView2 `postMessage` over an in-process virtual host (`https://busy-clawd.local`, zero TCP port), exchanges anonymous `Doing` frames over stdin/stdout pipes with `live.mjs`, toggles `WS_EX_TRANSPARENT` dynamically outside hitboxes, and probes composer geometry via Windows UI Automation (geometry & control type only — never reads text or titles).

## Event → Pose Mapping

| Transcript Event / Tool | Pose (`act`) | Notes |
| --- | --- | --- |
| `USER_INPUT` | `ponder` | Starts a new turn; clears prior unread dot and active sleep |
| `run_command`, `call_mcp_tool`, `manage_task`, unknown tools | `command` + reactions | Holds 1.8 s after `GENERIC` before decaying to `think`; nonzero exit triggers `oops`, repeat failure triggers `shield` (Esc keycap), same-turn retry success triggers `fixed` |
| `read_file`, `view_file`, `list_dir`, `grep_search`, `find_by_name`, `read_url_content`, `read_*` / `view_*` / `list_*` / `get_*` / `find_*` / `grep_*` / `search_*` | `read` | Reading / searching pose |
| `edit_file`, `write_file`, `replace_file_content`, `multi_replace_file_content`, `write_to_file` | `code` | Highest priority when batched with other tools; emits `artifact` reaction when `ArtifactMetadata` is present |
| `search_web`, tools matching `/browser/i` | `web` | Web search / browsing pose |
| `invoke_subagent`, `send_message`, `manage_subagents`, `define_subagent`, `run_workflow`, `swarm` | `team` | `send_message` with a UUID `Recipient` triggers paper plane / screen call; `image-generator` emits `easel`; `browser` or `BROWSER_HOST_FACTS` emits `shutter` |
| `ask_question` | `ponder` / `think` | Sets `question: true` to lift the overlay above inline question cards |
| `exit_plan_mode` | `blueprint` reaction | Unrolls an architectural blueprint on a drafting desk, stamps approval, and rolls it up |
| `enter_plan_mode`, `[plan review]`, `[plan review due]` | `review` reaction | Inspects blueprint nodes with a magnifying glass and highlights revisions |
| `update_steps` (when `done` count rises, `steps.length >= 2`) | `checklist` reaction | Ticks off items on a clipboard with a green progress bar (4 s debounce, immediate when all done) |
| `update_focus` | *(unchanged)* | Bookkeeping tool does not change the active pose |
| `schedule` (`DurationSeconds` 5 s – 12 h) | `sleep` | Enables the flat gray Möbius halo (`#a5a5a5`, `persistent: true` while timer is active); woken by `USER_INPUT`, `SYSTEM_MESSAGE`, cancel, error, or new work |
| `PLANNER_RESPONSE` (`DONE`, no `tool_calls`) | `done` or `sleep` | A detached job keeps the host visible with plain Zzz and a running terminal. A live scheduled timer owns the halo. With no remaining job or timer the host celebrates for about 4.4 s or until queued handoffs finish, then transitions to `idle` or keeps an `unread` dot until `last_user_view_time >= doneAt` (or `archived: true`, and `marked_as_unread` is not `true`) |
| Background `run_command` (`task-N`) | `shell: "running"` | The host stays awake in the turn. A heartbeat refreshes the matching job. A new prompt keeps detached jobs. A fresh `manage_task` call triggers `peek` for `status` with a matching active `TaskId` or `list` with any active job. A peek can delay the nap for four seconds. Handoffs take priority and `done` clears the peek. A matching `manage_task` kill retires the job immediately. Once the batch ends the terminal can show completed, failed or stopped. |
| External CLI agent work (`codex`, `claude`, `grok` / Grok Build, `dsh`, `opencode`, `aider`, `copilot`) | Mini guest beside its host on the native overlay | Live JSONL activity sync for Codex CLI, Claude Code, Grok Build, and uncompressed DeepSeek Harness (`dsh`), plus zero-I/O guest tracking for OpenCode, Aider, and Copilot CLI. A directly attributable zero exit triggers a four-second Clawd nuzzle. Failures use `oops` or `shield`. An unknown or indirect success cannot trigger a nuzzle. |
| Child brain dir (step 0 `SYSTEM_MESSAGE` with `sender=<parent-uuid>`) | Helper desk / nested mini | Up to 5 seated helpers (overflow shown as screen bars); leaves after ~2 min silence (30 min with open calls) |
| Active parent receiving `SYSTEM_MESSAGE` (`sender=<child-uuid>`) | Incoming letter | Envelope animation from screen |
| `CHECKPOINT` | `compact` + `summary` | Bookbinding press folds pages and stamps a green-check booklet (~4 s) |
| `PLANNER_RESPONSE` (`CANCELED`) | `pause` | Main pauses (~15 s); subagent closes laptop (`cut: "stopped"`) |
| `ERROR_MESSAGE` (`RESOURCE_EXHAUSTED`, `quota`, `rate limit`, `429`) | `spent` | Usage-limit scene (`slump` / `nightcap` / optional `bar`) |
| `ERROR_MESSAGE` (`attempt N`, `503`, `No capacity`, `Unavailable`, `tls`, `timeout`) | `stuck` | Retry signal (~15 s); conversation stays active |
| Other `ERROR_MESSAGE` | `lost` | Error state; subagent shows smoke + red cross (`cut: "failed"`) |

## Data Scope & Privacy

- Raw `transcript.jsonl` files contain prompts, source code, and command output. All parsing runs locally inside the Node worker.
- The worker inspects structural fields and selected tool arguments locally. It tokenizes `run_command.CommandLine` without executing it, reads `manage_task.Action` and `TaskId`, and checks scheduling, checklist, artifact and subagent fields. It uses message headers to link background tasks and helpers. Raw command strings can remain in memory for active calls and jobs. Retry matching uses SHA-256 digests. No prompts, command arguments, file paths, tool output or conversation UUIDs are sent to the renderer.
- Read receipts are read-only from `~/.gemini/antigravity/annotations/<uuid>.pbtxt` (sibling of `brain/`, capped at 64 KiB, cached by `mtime`/`size`, at most once every 700 ms per conversation). Only `last_user_view_time`, `marked_as_unread`, and `archived` are extracted via regex; conversation titles and other fields are ignored and never forwarded.
- The worker looks for local external agent session logs only while tracking a detected CLI work invocation. It checks simple literal commands for Codex CLI (`codex exec`/`review`), Claude Code (`claude -p`), Grok Build (`grok -p`/`grok build`), DeepSeek Harness (`dsh --profile headless`/`npx @deepseek-ai/dsh`), OpenCode (`opencode run`), Aider (`aider -m`), and Copilot CLI (`copilot -p`). Shell aliases, dynamic expressions and aggregate shell exit codes can be ambiguous. For live-synced agents it scans bounded local JSONL paths under `$CODEX_HOME` (default `~/.codex`), `$CLAUDE_CONFIG_DIR` (default `~/.claude`), `$GROK_HOME` (default `~/.grok`), and `$DSH_HOME` (default `~/.dsh`), verifying directory/file types (rejecting symlinks and Windows junctions), caching unchanged headers, and reading verified incremental deltas or bounded 512 KiB tails. OpenCode, Aider, Copilot CLI, and compressed/non-JSONL sessions stay in `ponder` with zero disk scanning. Session IDs and timestamps are used locally to check identity and timing; the renderer receives only numeric desk relationships and coarse activity, never session IDs or raw log text.
- Timestamp matching assumes a shared clock and one new root log per launch. Unresolved matches stay in `ponder`. A resumed log can predate the launch. A sole unrelated CLI log can look like the expected one while that log is absent. Timestamps alone cannot prove ownership.
- Runtime state under `~/.gemini/antigravity/plugin_data/busy-clawd-for-antigravity/` (or `PLUGIN_DATA`):
  - `crew.pid` — current worker PID
  - `crew.json` — anonymous status counters (`pid`, `display`, `act`, `agents`, `drawn`, `mains`, `halos`, `sleeping`, `unread`, `placement`)
  - `parallel-since` — empty marker file whose `mtime` records when parallel unread tracking first started so restarts restore unread desks from the last 12 h without importing older history
  - `paused` — empty marker created on Quit; cleared on the next `SessionStart`
  - `win-prefs.json` (Windows only) — local appearance, scale, and layout preferences
  - `webview2/` (Windows only) — persistent WebView2 user-data directory for the native overlay (smoke/test runs instead use an isolated temporary profile removed on exit)
- On macOS, appearance, character (`clawd` / `cloud` / `peach`), scale, and layout preferences are stored locally in `UserDefaults` (`io.github.kagurasayuki.busy-clawd-for-antigravity`).
- Unread desks are capped at the 6 most recently finished conversations. Note: Antigravity updates `last_user_view_time` when switching to a conversation, not continuously while staying on the same open chat, so a dot on the currently open conversation clears after switching away and back (or on the next prompt).

## Environment Variables

- `ANTIGRAVITY_HOME` — Override the default `~/.gemini/antigravity` root (scans only `$ANTIGRAVITY_HOME/brain`).
- `CODEX_HOME` — Override the default `~/.codex` root scanned when an external Codex CLI work command is active.
- `CLAUDE_CONFIG_DIR` — Override the default `~/.claude` root scanned when an external Claude Code CLI work command is active.
- `GROK_HOME` — Override the default `~/.grok` root scanned when an external Grok Build CLI work command is active.
- `DSH_HOME` — Override the default `~/.dsh` root scanned when an external DeepSeek Harness (`dsh`) work command is active.
- `PLUGIN_DATA` — Override runtime state directory (`crew.pid`, `crew.json`, `paused`, and on Windows `win-prefs.json` / `webview2/`).
- `BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY=browser` — Force the localhost browser view instead of the macOS or Windows overlay (also used to run the browser view from the standalone Windows CLI if WebView2 is unavailable).
- `BUSY_CLAWD_FOR_ANTIGRAVITY_TEST=1` — Launch the macOS or Windows helper in isolated test mode (never renders onscreen or writes `UserDefaults` / `win-prefs.json`; on Windows uses a unique temporary WebView2 profile cleaned up on exit and fails fast instead of falling back to a browser).

## Standalone CLI Modes

After building (`npm ci --ignore-scripts && npm run build`):

```sh
node dist/cli.mjs desktop [--demo] [--session ID] [--home PATH]
node dist/cli.mjs terminal [--demo] [--style auto|quarters|blocks] [--crew NAME] [--limit 0..5] [--still]
node dist/cli.mjs preview
```

## Architecture

- `src/events.ts`, `src/external-guest.ts`, `src/codex-guest.ts`, `src/receipts.ts`, `src/command-results.ts` — Antigravity transcript scanner, state machine, external CLI agent detection & optimized JSONL session sync, background `task-N` tracking, in-memory SHA-256 command retry matching, subagent/nested helper linking, sleep recovery, and `annotations/*.pbtxt` read/archive receipt parser.
- `src/plugin.ts` — Single-instance worker, lockfile management, Unix socket bridge, and browser fallback launcher.
- `src/cli.ts` — Standalone CLI entry (`desktop`, `terminal`, `preview`).
- `src/web.ts`, `src/engine.ts`, `src/stage.ts`, `src/desktop-art.ts`, `src/reactions.ts`, `src/command-art.ts`, `src/press-art.ts`, `src/agy-art.ts`, `src/halo.ts`, `src/zh.ts`, `src/art/*` — Pixel-art engine, reaction animations (command, press compaction, Antigravity tool scenes and the Codex handoff), composer multi-desk layout, wardrobe, crews, schedule, and Chinese localization.
- `native/BusyClawdForAntigravity.swift`, `native/Composer.swift`, `native/Info.plist` — macOS floating overlay and Accessibility composer probe.
- `native-win/Program.cs`, `native-win/Composer.cs`, `native-win/Hook.cs`, `native-win/app.manifest` — Windows WebView2 transparent overlay, UI Automation composer probe, and fast hook launcher.
- `scripts/build-win.ps1` — Builds Windows binaries using built-in `.NET Framework 4.x` `csc.exe` (no Visual Studio or .NET SDK required).
- `plugins/busy-clawd-for-antigravity/` — Self-contained Antigravity plugin (`plugin.json`, `hooks.json`, `scripts/start.sh`, `skills/`, `assets/`, `runtime/`).
- `vendor/busy-clawd/` — Upstream Clawd pixel-art renderer and license.

## Build & Verification

```sh
npm ci --ignore-scripts
npm run build
sh scripts/build-mac.sh
npm run check
npm test
node scripts/plugin-check.mjs
agy plugin validate plugins/busy-clawd-for-antigravity --strict
```

## Continuous integration & native binaries

- **CI workflow (`.github/workflows/ci.yml`)**: Runs typecheck (`npm run check`), unit tests (`npm test`), and `node scripts/plugin-check.mjs` on Ubuntu, macOS, and Windows, and fails if the committed runtime bundles (`plugins/busy-clawd-for-antigravity/runtime/`) differ from `npm run build`.
- **Native binaries workflow (`.github/workflows/native.yml`)**: Builds the universal macOS `.app` bundle and the Windows host (`BusyClawdForAntigravity.exe`) and hook launcher (`hook.exe`) from source (with the official Microsoft Edge WebView2 NuGet SDK pinned by SHA-256), runs the Windows host `--smoke-test`, and on `main` or manual dispatch attests build provenance and opens a `build: rebuild native binaries` PR from `ci/rebuild-native-binaries`.
- **Contributor PRs**: Do not commit hand-built native binaries (`.exe`, `.dll`, or `Busy Clawd for Antigravity.app`). The `binary-guard` CI job rejects PRs that modify those files; modify only the source files under `native/` or `native-win/`, and CI will open a rebuild PR after your change is merged.
- **Verify build provenance**:

```sh
gh attestation verify "plugins/busy-clawd-for-antigravity/runtime/BusyClawdForAntigravity.exe" --repo KaguraSayuki/busy-clawd-for-antigravity
gh attestation verify "plugins/busy-clawd-for-antigravity/scripts/hook.exe" --repo KaguraSayuki/busy-clawd-for-antigravity
gh attestation verify "plugins/busy-clawd-for-antigravity/runtime/Busy Clawd for Antigravity.app/Contents/MacOS/BusyClawdForAntigravity" --repo KaguraSayuki/busy-clawd-for-antigravity
```

Inspect live emissions against your real local brain directories (~5 s):

```sh
node scripts/live-check.mjs
```

Run the native Windows WebView2 & `Composer` geometry smoke test (headless, touches no user prefs):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-win.ps1
& "plugins/busy-clawd-for-antigravity/runtime/BusyClawdForAntigravity.exe" --smoke-test
```

Run the native macOS WebKit & `Composer` geometry smoke test (headless, touches no user prefs):

```sh
"plugins/busy-clawd-for-antigravity/runtime/Busy Clawd for Antigravity.app/Contents/MacOS/BusyClawdForAntigravity" \
  dist/index.html --smoke-test
```

Regenerate the documentation cover, social preview, composer demo, wardrobe screenshot, state comparison, and v0.2.0 action GIFs (`docs/cover.gif`, `docs/social-card.png`, `docs/turn.gif`, `docs/settings.png`, `docs/halo-states.png`, `docs/press-compact.gif`, `docs/actions/*.gif`; requires Google Chrome installed for Playwright):

```sh
npm run build
npm run art
```
