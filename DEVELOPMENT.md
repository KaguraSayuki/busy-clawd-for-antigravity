# Development Guide

## Architecture

- `src/events.ts` — Polls local Antigravity transcripts under `~/.gemini/antigravity/brain/<uuid>/.system_generated/logs/transcript.jsonl` (plus `antigravity-ide` and `antigravity-cli` roots when present, or `$ANTIGRAVITY_HOME/brain` if overridden). Maps `USER_INPUT`, `PLANNER_RESPONSE`, `GENERIC`, `SYSTEM_MESSAGE`, `ERROR_MESSAGE`, and `CHECKPOINT` records into anonymous `Doing` frames.
- `src/plugin.ts` — Single-instance background worker spawned by `plugins/busy-clawd-for-antigravity/scripts/start.sh`. Bridges `watch()` output to the macOS overlay over a private Unix domain socket (`/private/tmp/busy-clawd-for-antigravity.XXXXXX/crew`) or serves a localhost browser fallback on Linux / `BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY=browser`.
- `src/web.ts`, `src/engine.ts`, `src/stage.ts`, `src/halo.ts`, `src/art/*` — Pixel-art renderer, multi-desk composer layout, wardrobe, crews, and schedule UI.
- `native/BusyClawdForAntigravity.swift`, `native/Composer.swift`, `native/Info.plist` — Universal (`arm64` + `x86_64`) macOS `LSUIElement` floating `NSPanel` + `WKWebView` host targeting `com.google.antigravity`, with optional Accessibility composer probing (`AXManualAccessibility`).
- `plugins/busy-clawd-for-antigravity/` — Self-contained Antigravity plugin (`plugin.json`, root `hooks.json`, `scripts/start.sh`, `skills/`, `assets/`, and prebuilt `runtime/`).

## Build & Verify

```sh
npm ci --ignore-scripts
npm run build
sh scripts/build-mac.sh
npm run check
npm test
node scripts/plugin-check.mjs
agy plugin validate plugins/busy-clawd-for-antigravity --strict
```

### Live transcript check

Inspect what the watcher emits for your active local Antigravity conversations:

```sh
node scripts/live-check.mjs
```

### Native WebKit & geometry smoke test

Run the compiled macOS binary in isolated smoke-test mode (verifies `Composer` geometry preconditions, targeted AX options, and WebKit bridge rendering without showing a window):

```sh
"plugins/busy-clawd-for-antigravity/runtime/Busy Clawd for Antigravity.app/Contents/MacOS/BusyClawdForAntigravity" \
  dist/index.html --smoke-test
```

### CLI modes

```sh
node dist/cli.mjs desktop --demo   # Floating overlay with simulated scenes
node dist/cli.mjs terminal --demo  # Terminal 6-row preview
node dist/cli.mjs preview          # Offline wardrobe page in browser
```

## Environment Variables

- `ANTIGRAVITY_HOME` — Override the default `~/.gemini/antigravity` root (scans `$ANTIGRAVITY_HOME/brain`).
- `PLUGIN_DATA` — Override runtime state directory (`crew.pid`, `crew.json`, `paused`).
- `BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY=browser` — Force the local browser view instead of the macOS native overlay.
- `BUSY_CLAWD_FOR_ANTIGRAVITY_TEST=1` — Launch the macOS helper in isolated test mode (never renders onscreen or writes `UserDefaults`).
