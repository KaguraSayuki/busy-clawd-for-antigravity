import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { brainRoots, watch } from './events'
import { serveCrew } from './live-view'
import type { Doing } from './types'

const file = fileURLToPath(import.meta.url)
const runtime = dirname(file)
const home = resolve(process.env.ANTIGRAVITY_HOME || join(homedir(), '.gemini', 'antigravity'))
const data = resolve(process.env.PLUGIN_DATA || join(home, 'plugin_data', 'busy-clawd-for-antigravity'))
const lock = join(data, 'crew.pid')
const status = join(data, 'crew.json')
const paused = join(data, 'paused')
const mode = process.argv.at(-1)
const os = process.platform

function remove(path: string) {
  try { unlinkSync(path) } catch { /* Already removed or uninstalled. */ }
}
function owner() {
  try { return Number(readFileSync(lock, 'utf8')) } catch { return 0 }
}
function running() {
  const pid = owner()
  if (!Number.isSafeInteger(pid) || pid < 1) {
    // A concurrent worker may still be writing its PID.
    return Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 10_000
  }
  try { process.kill(pid, 0); return true }
  catch (err) { return (err as NodeJS.ErrnoException).code !== 'ESRCH' }
}

function launch() {
  if (mode !== 'session' && mode !== 'prompt') return
  if (process.env.SSH_CONNECTION || (os === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)) return
  if (os !== 'darwin' && os !== 'linux' && os !== 'win32') return
  if (mode === 'session') remove(paused)
  if (existsSync(paused) || running()) return
  const child = spawn(process.execPath, [file, 'worker'], {
    cwd: runtime, detached: true, stdio: 'ignore', windowsHide: true,
  })
  child.unref()
  process.exit(0)
}

function worker() {
  mkdirSync(data, { recursive: true, mode: 0o700 })
  if (existsSync(paused) || running()) return
  const stale = owner()
  if (existsSync(lock) && !running() && owner() === stale) remove(lock)
  try { writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }) }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return
    throw err
  }
  process.on('exit', () => {
    if (owner() === process.pid) { remove(status); remove(lock) }
  })
  const exit = () => process.exit(0)
  process.on('SIGINT', exit)
  process.on('SIGTERM', exit)
  const quit = () => {
    if (owner() === process.pid) writeFileSync(paused, '', { mode: 0o600 })
    exit()
  }
  let state: Doing = { act: 'idle', task: null, computer: 0, helpers: [], born: 0 }
  let display = 'starting', drawn = 0, mains = 0, halos = 0, latest = Date.now(), previous = ''
  let placement: string | undefined
  let send = (_doing: Doing) => {}
  let retryStatus = false
  const report = () => {
    if (owner() !== process.pid) exit()
    const agents = state.desks?.reduce((n, d) => n + d.helpers.length, 0) ?? state.helpers.length
    const unread = state.desks?.filter(d => d.unread).length ?? 0
    const sleeping = state.desks?.filter(d => d.act === 'sleep').length ?? Number(state.act === 'sleep')
    const json = JSON.stringify({ pid: process.pid, display, act: state.act, agents, drawn, mains, halos, sleeping, unread, placement })
    retryStatus = false
    if (previous === json) return
    const temp = status + '.' + process.pid + '.tmp'
    try {
      writeFileSync(temp, json, { flag: 'wx', mode: 0o600 })
      renameSync(temp, status)
      previous = json
    } catch {
      remove(temp)
      retryStatus = true
    }
  }
  setInterval(() => {
    if (!existsSync(file) || owner() !== process.pid ||
        (!state.desks?.length && state.act !== 'sleep' && Date.now() - latest > 30 * 60_000)) exit()
    if (retryStatus) report()
  }, 5_000)
  let pinned = false, parallel = false
  const overlay = (os === 'darwin' || os === 'win32') && process.env.BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY !== 'browser'
  watch({
    brains: brainRoots(process.env.ANTIGRAVITY_HOME),
    data,
    pinCurrent: () => pinned,
    pendingMs: 30 * 60_000,
    parallel: () => parallel,
  }, d => {
    state = d
    latest = Date.now()
    report()
    send(d)
  })
  function browser() {
    display = 'browser'
    send = () => {}
    report()
    serveCrew(runtime, () => state, url => {
      const [cmd, ...args] = os === 'darwin'
        ? ['/usr/bin/open', '-g', url]
        : os === 'win32'
          ? ['cmd', '/c', 'start', '', url]
          : ['xdg-open', url]
      const opener = spawn(cmd, args, { stdio: 'ignore', windowsHide: true })
      opener.on('error', exit)
      opener.on('exit', code => { if (code) exit() })
    }, quit)
  }
  if (!overlay) return browser()
  function acknowledge(ack: Record<string, any>) {
    if (!ack || typeof ack !== 'object') return
    if (ack.quit === true) quit()
    if (typeof ack.pin === 'boolean') pinned = ack.pin
    if (typeof ack.parallel === 'boolean') parallel = ack.parallel
    if (ack.ready === true) { display = 'overlay' }
    if (Number.isInteger(ack.helpers)) drawn = ack.helpers
    if (Number.isInteger(ack.mains)) mains = ack.mains
    if (Number.isInteger(ack.halos)) halos = ack.halos
    if (['hidden', 'permission', 'estimated', 'measured', 'holding', 'settings'].includes(ack.placement)) placement = ack.placement
    report()
  }
  if (os === 'win32') {
    const winExe = join(runtime, 'BusyClawdForAntigravity.exe')
    const isTest = process.env.BUSY_CLAWD_FOR_ANTIGRAVITY_TEST === '1'
    const winArgs = ['--plugin-bridge', '--runtime', runtime, '--data', data]
    if (isTest) winArgs.push('--test')
    const startHost = () => spawn(winExe, winArgs, {
      cwd: runtime, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    })
    const unavailable = () => {
      if (isTest) {
        display = 'failed'
        report()
        return process.exit(1)
      }
      browser()
    }
    let child: ReturnType<typeof startHost>
    try { child = startHost() } catch { return unavailable() }

    let phase: 'starting' | 'ready' | 'fallback' = 'starting'
    const killChild = () => {
      try { child.kill() } catch { /* already exited */ }
    }
    const finish = () => {
      if (phase === 'fallback') return
      if (phase === 'ready') return exit()
      phase = 'fallback'
      clearTimeout(deadline)
      process.off('exit', killChild)
      killChild()
      unavailable()
    }
    const deadline = setTimeout(finish, 20_000)
    process.on('exit', killChild)
    child.on('error', finish)
    child.on('close', finish)
    child.stdin.on('error', finish)
    const lines = createInterface({ input: child.stdout })
    lines.on('error', finish)
    lines.on('line', line => {
      if (phase === 'fallback') return
      let ack
      try { ack = JSON.parse(line) } catch { return }
      if (ack?.ready === true) {
        phase = 'ready'
        clearTimeout(deadline)
      }
      acknowledge(ack)
    })
    send = d => {
      if (phase === 'fallback') return
      if (!child.stdin.writable) return finish()
      try { child.stdin.write(JSON.stringify(d) + '\n') } catch { finish() }
    }
    send(state)
    return
  }
  // LaunchServices gives the helper its own Accessibility identity. Exchange
  // the same JSON over a private, single-use Unix socket. No TCP listener.
  const channel = mkdtempSync('/private/tmp/busy-clawd-for-antigravity.')
  const address = join(channel, 'crew')
  const cleanup = () => {
    remove(address)
    try { rmdirSync(channel) } catch { /* already removed */ }
  }
  process.on('exit', cleanup)
  let connected = false
  const server = createServer(socket => {
    if (connected) return socket.destroy()
    connected = true
    server.close()
    cleanup()
    process.off('exit', cleanup)
    socket.on('error', exit)
    socket.on('close', exit)
    createInterface({ input: socket }).on('line', line => {
      let ack
      try { ack = JSON.parse(line) } catch { return }
      if (ack?.ready) clearTimeout(timeout)
      acknowledge(ack)
    })
    send = d => { if (socket.writable) socket.write(JSON.stringify(d) + '\n') }
    send(state)
  })
  const timeout = setTimeout(exit, 15_000)
  server.on('error', exit)
  server.listen(address, () => {
    const args = ['-g', '-n', join(runtime, 'Busy Clawd for Antigravity.app'), '--args', '--plugin-bridge', address]
    if (process.env.BUSY_CLAWD_FOR_ANTIGRAVITY_TEST === '1') args.push('--test')
    const launcher = spawn('/usr/bin/open', args, { stdio: 'ignore' })
    launcher.on('error', exit)
    launcher.on('exit', code => { if (code && !connected) exit() })
  })
}

if (mode === 'worker') worker()
else launch()
