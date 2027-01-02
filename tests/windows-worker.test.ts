import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const runtime = resolve('plugins/busy-clawd-for-antigravity/runtime')
// Run the exact shipped bundle in an isolated directory. Stub the opener only.
// For race cases, replace the child with real Node streams and invoke the
// timer callback explicitly to avoid timing-dependent sleeps.
const preload = String.raw`
import cp from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { PassThrough } from 'node:stream'
import assert from 'node:assert/strict'
import { join } from 'node:path'

const mode = process.env.PROBE
const status = join(process.env.PLUGIN_DATA, 'crew.json')
const read = () => JSON.parse(fs.readFileSync(status, 'utf8'))
const spawn = cp.spawn
const interval = globalThis.setInterval
const timer = globalThis.setTimeout
const rename = fs.renameSync
let tick, expire, failures = 0, browsers = 0, kills = 0
globalThis.setInterval = (fn, ms, ...args) => {
  if (ms === 5000 && !tick) tick = fn
  return interval(fn, ms, ...args)
}
globalThis.setTimeout = (fn, ms, ...args) => {
  if (ms === 20000) expire = fn
  return timer(fn, ms, ...args)
}
fs.renameSync = (from, to) => {
  if (mode.startsWith('rename') && to === status &&
      JSON.parse(fs.readFileSync(from,'utf8')).display === 'overlay' && failures++ === 0) {
    throw Object.assign(new Error('sharing violation'), { code: 'EBUSY' })
  }
  return rename(from, to)
}
cp.spawn = (cmd, args, opts) => {
  if (!cmd.endsWith('BusyClawdForAntigravity.exe')) {
    assert.match(args.join(' '), /http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]+\/index\.html/)
    ++browsers
    setImmediate(() => {
      assert.equal(browsers, 1)
      assert.equal(read().display, 'browser')
      if (mode === 'timeout' || mode === 'late') assert.equal(kills, 1)
      console.log('browser once')
      process.exit(0)
    })
    return new EventEmitter()
  }
  if (mode === 'missing' || mode === 'invalid') return spawn(cmd, args, { ...opts, windowsHide: true })
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() })
  const ack = msg => child.stdout.write(JSON.stringify(msg) + '\n')
  child.kill = () => { kills++; return true }
  setImmediate(() => {
    if (mode === 'pipe') return child.stdin.emit('error', Object.assign(new Error('broken pipe'), { code: 'EPIPE' }))
    if (mode === 'read') return child.stdout.emit('error', Object.assign(new Error('broken pipe'), { code: 'ECONNRESET' }))
    if (mode === 'early') return child.emit('close', 1)
    if (mode === 'timeout' || mode === 'late') {
      expire()
      if (mode === 'late') ack({ready: true, parallel: true})
      child.emit('close', 1)
      return
    }
    if (mode === 'quit') { ack({quit: true}); return }
    ack({ready: true})
    if (mode === 'rename-repeat') ack({ready: true})
    if (mode === 'rename-idle') tick()
    assert.equal(read().display, 'overlay')
    assert.equal(browsers, 0)
    if (mode.startsWith('rename')) assert.equal(failures, 2)
    console.log('overlay')
    child.emit('close', 0)
  })
  return child
}
syncBuiltinESMExports()
`

for (const mode of ['missing', 'invalid', 'early', 'pipe', 'read', 'timeout', 'late', 'ready', 'quit', 'rename-repeat', 'rename-idle']) {
  test('isolated Windows worker ' + mode, { skip: process.platform !== 'win32' }, () => {
    const temp = mkdtempSync(join(tmpdir(), 'bcfa-worker-'))
    try {
      const live = join(temp, 'live.mjs')
      const preloadFile = join(temp, 'preload.mjs')
      copyFileSync(join(runtime, 'live.mjs'), live)
      writeFileSync(preloadFile, preload)
      if (mode === 'invalid') writeFileSync(join(temp, 'BusyClawdForAntigravity.exe'), 'corrupt')
      const r = spawnSync(process.execPath, ['--import', pathToFileURL(preloadFile).href, live, 'worker'], {
        cwd: temp, encoding: 'utf8', windowsHide: true, timeout: 10_000,
        env: {
          ...process.env, PLUGIN_DATA: temp, ANTIGRAVITY_HOME: temp, PROBE: mode,
          BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY: 'overlay', BUSY_CLAWD_FOR_ANTIGRAVITY_TEST: '0',
        },
      })
      assert.ifError(r.error)
      assert.equal(r.status, 0, r.stderr)
      assert.equal(r.stderr, '')
      const expected = mode === 'quit' ? '' : mode.startsWith('rename') || mode === 'ready' ? 'overlay' : 'browser once'
      assert.equal(r.stdout.trim(), expected)
      assert.equal(existsSync(join(temp, 'paused')), mode === 'quit')
      assert.equal(existsSync(join(temp, 'crew.pid')), false)
      assert.equal(existsSync(join(temp, 'crew.json')), false)
      assert.equal(readdirSync(temp).some(f => f.endsWith('.tmp')), false)
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })
}

