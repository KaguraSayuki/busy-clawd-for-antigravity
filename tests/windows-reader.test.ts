import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { watch } from '../src/events.ts'
import { receiptReader } from '../src/receipts.ts'

const id = '11111111-1111-4111-8111-111111111111'
const linkType = process.platform === 'win32' ? 'junction' : 'dir'
function fixture() {
  const top = mkdtempSync(join(tmpdir(), 'bcfa-reader-'))
  const outside = join(top, 'outside')
  const home = join(top, 'home')
  const brain = join(home, 'brain')
  const dir = join(brain, id, '.system_generated')
  const logs = join(dir, 'logs')
  const annotations = join(home, 'annotations')
  mkdirSync(dir, { recursive: true })
  mkdirSync(outside)
  return { top, home, outside, brain, dir, logs, annotations }
}
function blockOnce(file: string) {
  const open = fs.openSync
  let opens = 0
  fs.openSync = (path, flags, mode) => {
    if (path === file && ++opens === 1) throw Object.assign(new Error('sharing violation'), { code: 'EBUSY' })
    return open(path, flags, mode)
  }
  syncBuiltinESMExports()
  return () => { fs.openSync = open; syncBuiltinESMExports() }
}

test('a transcript under a linked logs directory stays outside the scanner', t => {
  const { top, brain, outside, logs } = fixture()
  t.after(() => rmSync(top, { recursive: true, force: true }))
  symlinkSync(outside, logs, linkType)
  const message = { type: 'USER_INPUT', source: 'USER_EXPLICIT', step_index: 0, status: 'DONE', created_at: new Date().toISOString() }
  writeFileSync(join(outside, 'transcript.jsonl'), JSON.stringify(message) + '\n')
  const acts: string[] = []
  const stop = watch({ brains: [brain], parallel: () => true }, d => acts.push(d.act))
  stop()
  assert.deepEqual(acts, ['idle'])
})
test('a linked annotations directory cannot supply a receipt', t => {
  const { top, brain, outside, annotations } = fixture()
  t.after(() => rmSync(top, { recursive: true, force: true }))
  symlinkSync(outside, annotations, linkType)
  writeFileSync(join(outside, id + '.pbtxt'), 'marked_as_unread:true')
  assert.equal(receiptReader()(brain, id, Date.now()), undefined)
})
test('a temporarily locked annotation is retried without an mtime change', t => {
  const { top, brain, annotations } = fixture()
  t.after(() => rmSync(top, { recursive: true, force: true }))
  mkdirSync(annotations)
  const path = join(annotations, id + '.pbtxt')
  writeFileSync(path, 'marked_as_unread:true')
  const read = receiptReader()
  const restore = blockOnce(path)
  const now = Date.now()
  try { assert.equal(read(brain, id, now), undefined) } finally { restore() }
  assert.equal(read(brain, id, now + 10_000)?.markedUnread, true)
})
test('a temporarily locked finish scan is retried even when the transcript is unchanged', t => {
  const { top, brain, logs, annotations } = fixture()
  t.after(() => rmSync(top, { recursive: true, force: true }))
  mkdirSync(logs)
  mkdirSync(annotations)
  const file = join(logs, 'transcript.jsonl')
  let now = Date.now()
  const done = new Date(now - 20 * 60_000)
  const before = new Date(done.getTime() - 60_000)
  writeFileSync(file, JSON.stringify({type:'PLANNER_RESPONSE',status:'DONE',created_at:done.toISOString()}) + '\n')
  utimesSync(file, done, done)
  writeFileSync(join(annotations, id + '.pbtxt'), 'marked_as_unread:true')
  const marker = join(top, 'parallel-since')
  writeFileSync(marker, '')
  utimesSync(marker, before, before)
  let poll: (() => void) | undefined
  t.mock.method(Date, 'now', () => now)
  t.mock.method(globalThis, 'setInterval', (fn: () => void) => { poll = fn; return undefined })
  const restore = blockOnce(file)
  const history: boolean[] = []
  try {
    const stop = watch({ brains: [brain], data: top, parallel: () => true }, d => history.push(!!d.desks?.some(desk => desk.unread)))
    assert.deepEqual(history, [false])
    now += 10_001
    assert.ok(poll)
    poll()
    stop()
    assert.deepEqual(history, [false, true])
  } finally { restore() }
})

