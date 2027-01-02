import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Run after npm run build. The fake host consumes actual watcher frames over a
// Node stream. Trigger each poll explicitly so the test never depends on timing.
test('standalone Windows CLI honors pin, parallel, unpin and quit on stdout', { skip: process.platform !== 'win32' }, () => {
  const temp = mkdtempSync(join(tmpdir(), 'bcfa-cli-'))
  try {
    const dist = join(temp, 'dist')
    const runtime = join(temp, 'plugins', 'busy-clawd-for-antigravity', 'runtime')
    mkdirSync(dist, { recursive: true })
    mkdirSync(runtime, { recursive: true })
    const cli = join(dist, 'cli.mjs')
    copyFileSync(resolve('dist/cli.mjs'), cli)
    writeFileSync(join(runtime, 'BusyClawdForAntigravity.exe'), '')
    for (const id of ['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222']) {
      const logs = join(temp, 'brain', id, '.system_generated', 'logs')
      mkdirSync(logs, { recursive: true })
      const message = { type: 'USER_INPUT', source: 'USER_EXPLICIT', step_index: 0, status: 'DONE', created_at: new Date().toISOString() }
      writeFileSync(join(logs, 'transcript.jsonl'), JSON.stringify(message) + '\n')
    }
    const preload = join(temp, 'cli-preload.mjs')
    writeFileSync(preload, String.raw`
import cp from 'node:child_process'
import { EventEmitter } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'
import { PassThrough } from 'node:stream'
import assert from 'node:assert/strict'
const frame = []
const handle = {}
let poll, stopped = false
const interval = globalThis.setInterval
const clear = globalThis.clearInterval
globalThis.setInterval = (fn, ms, ...args) => {
  if (ms !== 350) return interval(fn, ms, ...args)
  poll = fn
  return handle
}
globalThis.clearInterval = h => {
  if (h === handle) { stopped = true; return }
  return clear(h)
}
cp.spawn = (cmd, args) => {
  assert.ok(cmd.endsWith('BusyClawdForAntigravity.exe'))
  assert.ok(args.includes('--plugin-bridge'))
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() })
  child.stdin.on('data', b => frame.push(JSON.parse(b.toString())))
  const ack = a => child.stdout.write(JSON.stringify(a) + '\n')
  setImmediate(() => {
    assert.equal(frame.at(-1).desks.length, 2)
    child.stdout.write('not-json\nnull\n')
    ack({pin:true})
    poll()
    assert.equal(frame.at(-1).desks.length, 1)
    ack({parallel:false})
    poll()
    assert.equal(frame.at(-1).desks, undefined)
    ack({parallel:true, pin:false})
    poll()
    assert.equal(frame.at(-1).desks.length, 2)
    ack({quit:true})
    assert.equal(stopped, true)
    assert.equal(child.stdin.writableEnded, true)
    console.log('2 > 1 > single > 2 > stopped')
    child.emit('close', 0)
  })
  return child
}
syncBuiltinESMExports()
`)
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, cli, 'desktop'], {
      cwd: temp, encoding: 'utf8', windowsHide: true, timeout: 10_000,
      env: { ...process.env, ANTIGRAVITY_HOME: temp, PLUGIN_DATA: temp, BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY: 'overlay' },
    })
    assert.ifError(r.error)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout.trim(), '2 > 1 > single > 2 > stopped')
    assert.equal(r.stderr, '')
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

