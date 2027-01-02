import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { brainRoots, watch } from './events'
import { demo } from './engine'
import { styleFor } from './art/cells'
import { CREWS } from './art/crews'
import { terminal } from './terminal'
import { serveCrew } from './live-view'
import type { Doing } from './types'

const help = `Busy Clawd for Antigravity · animated companion for local Antigravity conversations

busy-clawd-for-antigravity [desktop|terminal|preview] [options]

  desktop       Floating companion on macOS/Windows (browser fallback elsewhere)
  terminal      Six rows in a separate terminal pane (default on Linux/other)
  preview       Open the offline wardrobe demo in your browser

  --demo        Run a simulated turn without reading any Antigravity transcripts
  --session ID  Follow a specific conversation UUID
  --home PATH   Override ANTIGRAVITY_HOME (default ~/.gemini/antigravity)
  --help        Show help

Terminal only
  --style auto|quarters|blocks   Choose Unicode block style
  --crew NAME                    Choose an outfit set
  --limit 0..5                   Number of helpers
  --still                        Reduce motion

Crew names: ${Object.keys(CREWS).join(', ')}`

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = join(root, 'dist')

function windowsPowerShell() {
  return join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      demo: { type: 'boolean' },
      still: { type: 'boolean' },
      home: { type: 'string' },
      session: { type: 'string' },
      crew: { type: 'string' },
      style: { type: 'string' },
      limit: { type: 'string' },
    },
  })
  if (v.help) return console.log(help)
  if (positionals.length > 1) throw Error(help)
  const cmd = positionals[0] ?? (process.platform === 'darwin' || process.platform === 'win32' ? 'desktop' : 'terminal')
  const html = join(dist, 'index.html')

  if (cmd === 'preview') {
    // Keep the path out of any shell program text. cmd /c expands %VAR% and
    // interprets metacharacters in otherwise valid, whitespace-free filenames.
    const open = process.platform === 'win32'
      ? spawnSync(windowsPowerShell(), [
          '-NoProfile', '-NonInteractive', '-Command',
          'Start-Process -FilePath $env:BUSY_CLAWD_PREVIEW -ErrorAction Stop',
        ], { windowsHide: true, env: { ...process.env, BUSY_CLAWD_PREVIEW: html } })
      : spawnSync(process.platform === 'darwin' ? 'open' : 'xdg-open', [html])
    if (open.status !== 0) throw Error('Open the local file ' + html)
    return
  }

  let parallel = true, pinned = false
  const watchOpts = {
    brains: brainRoots(v.home),
    session: v.session,
    pendingMs: 30 * 60_000,
    pinCurrent: () => pinned,
    parallel: () => parallel,
  }
  const feed = (send: (d: Doing) => void) => v.demo ? demo(send) : watch(watchOpts, send)

  if (cmd === 'terminal') {
    if (v.crew && !Object.hasOwn(CREWS, v.crew)) throw Error('Unknown crew. See --help.')
    if (v.limit !== undefined && !/^[0-5]$/.test(v.limit)) throw Error('Use --limit 0 through 5.')
    if (v.style && !['auto', 'blocks', 'quarters'].includes(v.style)) throw Error('Use --style auto, blocks or quarters.')
    const style = styleFor(v.style, { term: process.env.TERM, program: process.env.TERM_PROGRAM, vte: process.env.VTE_VERSION })
    return terminal(style, !!v.still, Number(v.limit ?? 5), v.crew, feed)
  }

  if (cmd !== 'desktop') throw Error(help)

  if ((process.platform !== 'darwin' && process.platform !== 'win32') || process.env.BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY === 'browser') {
    let state: Doing = { act: 'idle', task: null, computer: 0, helpers: [], born: 0 }
    const stop = feed(d => { state = d })
    const exit = () => { stop(); process.exit(0) }
    serveCrew(dist, () => state, url => {
      const [opener, ...args] = process.platform === 'darwin'
        ? ['/usr/bin/open', '-g', url]
        : process.platform === 'win32'
          ? ['cmd', '/c', 'start', '', url]
          : ['xdg-open', url]
      const child = spawn(opener, args, { stdio: 'ignore' })
      child.on('error', exit)
    }, exit)
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, exit)
    return
  }

  if (process.platform === 'win32') {
    const pluginRuntime = join(root, 'plugins', 'busy-clawd-for-antigravity', 'runtime')
    const host = join(pluginRuntime, 'BusyClawdForAntigravity.exe')
    const builder = join(root, 'scripts', 'build-win.ps1')
    const sources = ['Program.cs', 'Composer.cs', 'app.manifest'].map(name => join(root, 'native-win', name))
    // npm installs have the prebuilt runtime but no build scripts. Extraction
    // timestamps are meaningful only for developers working in a source checkout.
    if (!existsSync(builder) && !existsSync(host)) throw Error('Windows companion missing. Reinstall the package.')
    if (existsSync(builder) && (!existsSync(host) || sources.some(source =>
        existsSync(source) && statSync(host).mtimeMs < statSync(source).mtimeMs))) {
      console.error('Building the Windows companion…')
      const result = spawnSync(windowsPowerShell(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', builder], { stdio: 'inherit', windowsHide: true })
      if (result.status !== 0) throw Error('Windows build failed. Ensure .NET Framework 4.x csc.exe is available.')
    }
    const runtimeDir = existsSync(html) ? dist : pluginRuntime
    const child = spawn(host, ['--plugin-bridge', '--runtime', runtimeDir], { stdio: ['pipe', 'pipe', 'inherit'] })
    const stop = feed(d => {
      if (child.stdin && !child.stdin.destroyed && child.stdin.writable) {
        try { child.stdin.write(JSON.stringify(d) + '\n') } catch { /* closing */ }
      }
    })
    const lines = createInterface({ input: child.stdout })
    lines.on('error', () => { stop(); child.stdin.end(); process.exitCode = 1 })
    lines.on('line', line => {
      let ack: Record<string, unknown>
      try { ack = JSON.parse(line) } catch { return }
      if (!ack || typeof ack !== 'object') return
      if (ack.quit === true) { stop(); child.stdin.end() }
      if (typeof ack.pin === 'boolean') pinned = ack.pin
      if (typeof ack.parallel === 'boolean') parallel = ack.parallel
    })
    child.stdin.on('error', stop)
    child.on('error', e => { stop(); console.error(e.message); process.exitCode = 1 })
    child.on('close', code => { stop(); process.exitCode = process.exitCode || (code ?? 1) })
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, () => { stop(); child.stdin.end() })
    return
  }

  const sources = ['BusyClawdForAntigravity.swift', 'Composer.swift'].map(name => join(root, 'native', name))
  const host = join(dist, 'BusyClawdForAntigravity')
  if (!existsSync(host) || sources.some(source => statSync(host).mtimeMs < statSync(source).mtimeMs)) {
    console.error('Building the macOS companion…')
    const result = spawnSync('swiftc', ['-O', ...sources, '-o', host], { stdio: 'inherit' })
    if (result.status !== 0) throw Error('Swift build failed. Install Xcode Command Line Tools with xcode-select --install.')
  }
  const child = spawn(host, [html], { stdio: ['pipe', 'inherit', 'inherit'] })
  const stop = feed(d => child.stdin.write(JSON.stringify(d) + '\n'))
  child.stdin.on('error', stop)
  child.on('error', e => { stop(); console.error(e.message); process.exitCode = 1 })
  child.on('exit', code => { stop(); process.exitCode = code ?? 0 })
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, () => { stop(); child.stdin.end() })
}

try { main() } catch (e) { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1 }
