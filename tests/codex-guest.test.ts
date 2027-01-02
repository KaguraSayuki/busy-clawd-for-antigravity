import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isCodexWorkCommand } from '../src/codex-guest.ts'
import { watch, type WatchOptions } from '../src/events.ts'
import { Engine, idle } from '../src/engine.ts'
import { clawdPicture } from '../src/desktop-art.ts'
import { compose, locate } from '../src/stage.ts'
import * as art from '../src/clawd.ts'
import type * as cloud from '../src/cloud.ts'
import type { Doing } from '../src/types'

const MAIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const driver = art as unknown as typeof cloud

function makeEnv() {
  const root = mkdtempSync(join(tmpdir(), 'bcfa-codex-guest-'))
  const brain = join(root, 'antigravity', 'brain')
  const data = join(root, 'data')
  const codexHome = join(root, 'codex')
  mkdirSync(brain, { recursive: true })
  mkdirSync(data, { recursive: true })
  mkdirSync(codexHome, { recursive: true })

  const logPath = (id: string) => {
    const dir = join(brain, id, '.system_generated', 'logs')
    mkdirSync(dir, { recursive: true })
    return join(dir, 'transcript.jsonl')
  }
  const writeStep = (id: string, step: Record<string, unknown>, at = new Date()) => {
    appendFileSync(logPath(id), JSON.stringify({ status: 'DONE', created_at: at.toISOString(), ...step }) + '\n')
  }
  const todaySessionDir = (now = new Date()) => {
    const dir = join(
      codexHome,
      'sessions',
      String(now.getFullYear()),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0'),
    )
    mkdirSync(dir, { recursive: true })
    return dir
  }
  const cleanup = () => rmSync(root, { recursive: true, force: true })
  return { root, brain, data, codexHome, writeStep, todaySessionDir, cleanup }
}

function startWatch(opts: WatchOptions) {
  let latest: Doing = { act: 'idle', task: null, computer: 0, helpers: [], born: 0 }
  const stop = watch(opts, d => { latest = d })
  return { get: () => latest, stop }
}

async function waitFor(get: () => Doing, pred: (d: Doing) => boolean, ms = 4000): Promise<Doing> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const d = get()
    if (pred(d)) return d
    await new Promise(r => setTimeout(r, 60))
  }
  throw new Error('Timed out waiting for state. Last: ' + JSON.stringify(get()))
}

test('isCodexWorkCommand matches real Codex CLI work invocations and rejects version/plugin/path mentions', () => {
  for (const cmd of [
    'codex exec "audit this repo"',
    'codex.exe exec -m gpt-6.3-astra -c model_reasoning_effort=ultra "check PR"',
    'Get-Content prompt.txt | & "C:\\Program Files\\Codex\\codex.exe" exec -',
    'Set-Location repo; codex review --base main',
    'CODEX_HOME=/tmp/c codex --full-auto exec "fix tests"',
    'codex.cmd -m o3 resume --last',
  ]) {
    assert.equal(isCodexWorkCommand(cmd), true, 'expected match: ' + cmd)
  }
  for (const cmd of [
    'codex --version',
    'codex.exe -V',
    'codex --help',
    'codex plugin list',
    'codex.exe plugin marketplace add KaguraSayuki/busy-clawd-for-codex',
    'codex login',
    'git clone https://github.com/KaguraSayuki/busy-clawd-for-codex',
    'Get-Content C:\\Users\\me\\codex_repo\\src\\events.ts',
    'npm test',
  ]) {
    assert.equal(isCodexWorkCommand(cmd), false, 'expected reject: ' + cmd)
  }
})

test('background task-N keeps main desk alive with Zzz nap (no halo) even after turn ends, then wakes on finish', async () => {
  const env = makeEnv()
  const { get, stop } = startWatch({ brains: [env.brain], data: env.data, codexHome: env.codexHome, parallel: () => true })
  try {
    env.writeStep(MAIN_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'run long build' })
    await waitFor(get, d => d.act === 'ponder')

    env.writeStep(MAIN_ID, {
      step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm run long-build' } }],
    })
    env.writeStep(MAIN_ID, {
      step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE',
      content: `Tool is running as a background task with task id: ${MAIN_ID}/task-1`,
    })
    // Agent ends its turn waiting for task-1 wakeup notification.
    env.writeStep(MAIN_ID, {
      step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE',
      content: 'Waiting for background build...',
    })

    const napping = await waitFor(get, d => d.act === 'sleep' && d.shell === 'running')
    assert.notEqual(napping.persistent, true, 'background task Zzz must not draw timer halo')
    assert.equal(napping.desks?.length, 1, 'main desk must stay visible, not hibernate')
    assert.equal(napping.desks?.[0]?.act, 'sleep')
    assert.notEqual(napping.desks?.[0]?.unread, true)

    // Task completes -> wakes up with completed shell status
    env.writeStep(MAIN_ID, {
      step_index: 4, source: 'SYSTEM', type: 'SYSTEM_MESSAGE',
      content: `[Message] sender=${MAIN_ID}/task-1 content=Task id "${MAIN_ID}/task-1" finished with result:\nCommand exited with code 0.\n`,
    })
    const woke = await waitFor(get, d => d.act === 'think' && d.shell === 'completed')
    assert.equal(woke.act, 'think')
    assert.equal(woke.shell, 'completed')
  } finally {
    stop()
    env.cleanup()
  }
})

test('external Codex CLI spawns a mini guest desk synced to live session JSONL and plays nuzzle on clean handoff', async () => {
  const env = makeEnv()
  const dir = env.todaySessionDir()
  const now = new Date()

  // Distractors: Codex Desktop session (`vscode`) + subagent session (`source` object) + symlinked file
  writeFileSync(join(dir, 'rollout-desktop.jsonl'), [
    { timestamp: now.toISOString(), type: 'session_meta', payload: { originator: 'Codex Desktop', source: 'vscode' } },
    { timestamp: now.toISOString(), type: 'event_msg', payload: { type: 'web_search_begin' } },
  ].map(r => JSON.stringify(r)).join('\n') + '\n')

  writeFileSync(join(dir, 'rollout-sub.jsonl'), [
    { timestamp: now.toISOString(), type: 'session_meta', payload: { originator: 'codex_exec', source: { subagent: {} } } },
    { timestamp: now.toISOString(), type: 'event_msg', payload: { type: 'patch_apply_begin' } },
  ].map(r => JSON.stringify(r)).join('\n') + '\n')

  const outside = join(env.root, 'outside')
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(outside, 'secret.jsonl'), [
    { timestamp: now.toISOString(), type: 'session_meta', payload: { originator: 'codex_exec', source: 'exec' } },
    { timestamp: now.toISOString(), type: 'event_msg', payload: { type: 'web_search_begin' } },
  ].map(r => JSON.stringify(r)).join('\n') + '\n')
  try { symlinkSync(join(outside, 'secret.jsonl'), join(dir, 'rollout-link.jsonl')) } catch { /* Windows without symlink priv */ }

  const { get, stop } = startWatch({ brains: [env.brain], data: env.data, codexHome: env.codexHome, parallel: () => true })
  try {
    env.writeStep(MAIN_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'ask astra to audit' })
    env.writeStep(MAIN_ID, {
      step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'codex.exe exec -m gpt-6.3-astra "SECRET_AUDIT_PROMPT"' } }],
    })
    env.writeStep(MAIN_ID, {
      step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE',
      content: `Tool is running as a background task with task id: ${MAIN_ID}/task-9`,
    })
    env.writeStep(MAIN_ID, {
      step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE',
      content: 'Waiting for Astra...',
    })

    // Before Codex writes its own CLI JSONL, guest still appears in ponder (ignoring vscode/subagent/link!)
    const initial = await waitFor(get, d => d.desks?.some(desk => desk.guest === true) === true)
    const hostDesk = initial.desks!.find(desk => !desk.guest)!
    const guestDesk = initial.desks!.find(desk => desk.guest)!
    assert.equal(hostDesk.act, 'sleep')
    assert.notEqual(hostDesk.persistent, true)
    assert.equal(guestDesk.hostSeat, hostDesk.seat)
    assert.equal(guestDesk.act, 'ponder')
    assert.doesNotMatch(JSON.stringify(initial), /SECRET_AUDIT_PROMPT/i)

    // Real codex_exec JSONL appears and edits code -> guest switches to `code`
    const cliLog = join(dir, 'rollout-real-cli.jsonl')
    writeFileSync(cliLog, [
      { timestamp: new Date().toISOString(), type: 'session_meta', payload: { originator: 'codex_exec', source: 'exec' } },
      { timestamp: new Date().toISOString(), type: 'event_msg', payload: { type: 'task_started' } },
      { timestamp: new Date().toISOString(), type: 'event_msg', payload: { type: 'patch_apply_begin' } },
    ].map(r => JSON.stringify(r)).join('\n') + '\n')
    const coding = await waitFor(get, d => d.desks?.find(desk => desk.guest)?.act === 'code', 4000)
    assert.equal(coding.desks?.find(desk => desk.guest)?.act, 'code')

    // Codex runs a read command -> guest switches to `read`
    appendFileSync(cliLog, JSON.stringify({
      timestamp: new Date().toISOString(),
      type: 'event_msg',
      payload: { type: 'item_started', item: { type: 'CommandExecution', parsed_cmd: [{ type: 'read' }] } },
    }) + '\n')
    await waitFor(get, d => d.desks?.find(desk => desk.guest)?.act === 'read', 4000)

    // Codex task finishes cleanly (exit 0) -> guest retires, main wakes up and plays handoff `nuzzle` ("贴贴")!
    env.writeStep(MAIN_ID, {
      step_index: 4, source: 'SYSTEM', type: 'SYSTEM_MESSAGE',
      content: `[Message] sender=${MAIN_ID}/task-9 content=Task id "${MAIN_ID}/task-9" finished with result:\nCommand exited with code 0.\n`,
    })
    const nuzzled = await waitFor(get, d => d.reactions?.some(r => r.kind === 'nuzzle') === true, 4000)
    assert.equal(nuzzled.act, 'think')
    assert.equal(nuzzled.desks?.some(desk => desk.guest), false)
    assert.doesNotMatch(JSON.stringify(nuzzled), /SECRET_AUDIT_PROMPT|rollout-real-cli/i)

    // Failed Codex CLI task -> retires guest and emits oops (NOT nuzzle)
    const nuzzleCount = nuzzled.reactions?.filter(r => r.kind === 'nuzzle').length ?? 0
    env.writeStep(MAIN_ID, {
      step_index: 5, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'codex.exe exec "second audit"' } }],
    })
    env.writeStep(MAIN_ID, {
      step_index: 6, source: 'MODEL', type: 'GENERIC', status: 'DONE',
      content: `Tool is running as a background task with task id: ${MAIN_ID}/task-10`,
    })
    await waitFor(get, d => d.desks?.some(desk => desk.guest === true) === true, 4000)
    env.writeStep(MAIN_ID, {
      step_index: 7, source: 'SYSTEM', type: 'SYSTEM_MESSAGE',
      content: `[Message] sender=${MAIN_ID}/task-10 content=Task id "${MAIN_ID}/task-10" finished with result:\nCommand exited with code 1.\n`,
    })
    const failed = await waitFor(get, d => d.reactions?.some(r => r.kind === 'oops' && r.mini) === true, 4000)
    assert.equal(failed.desks?.some(desk => desk.guest), false)
    assert.equal(failed.reactions?.filter(r => r.kind === 'nuzzle').length ?? 0, nuzzleCount)
  } finally {
    stop()
    env.cleanup()
  }
})

test('mini-scale guest desk renders beside host on shared floor at 5/8 scale and responds to clicks', () => {
  const host = new Engine(art.NOBODY, {}, false, driver)
  host.update({ ...idle, act: 'sleep', shell: 'running' })
  const guest = new Engine(art.NOBODY, {}, false, driver)
  guest.update({ ...idle, act: 'code', task: 'code', computer: 1 })
  for (let i = 0; i < 60; i++) { host.advance(); guest.advance() }

  const hostPic = clawdPicture(host, false, true)
  const guestPic = { ...clawdPicture(guest, false, false), miniScale: 5 / 8, hostDesk: 0 }
  const vp = { width: 736, height: 96, gap: 180, zoom: 1.5 }
  const { layout, parts, hits } = compose([hostPic, guestPic], vp)

  assert.equal(layout.places.length, 2)
  const hostSlot = layout.places.find(p => p.desk === 0)!
  const guestSlot = layout.places.find(p => p.desk === 1)!
  assert.equal(hostSlot.side, guestSlot.side)
  assert.equal(guestSlot.factor, 5 / 8)
  assert.ok(guestSlot.x + guestSlot.units * layout.scale <= hostSlot.x + 1e-6, 'guest sits beside host without overlap')

  const left = (vp.width - vp.gap) / 2
  assert.ok(parts.every(([x, y, w, h]) => y >= 0 && y + h <= vp.height + 0.001 && w > 0 && h > 0 &&
    (x + w <= left + 0.001 || x >= vp.width - left - 0.001)))
  assert.equal(hits.length, 2)

  // Both main and mini guest rest on the shared bottom floor (y + h === vp.height)
  const guestHit = hits[1]
  assert.ok(Math.abs(guestHit[1] + guestHit[3] - vp.height) < 1.5)
  assert.ok(guestHit[3] < hits[0][3] || guestHit[2] < hits[0][2], 'guest desk is visibly mini-scaled')

  // Clicking inside the mini guest desk resolves to desk 1
  const clicked = locate(layout, guestSlot.x + guestSlot.units * layout.scale / 2, vp.height - 6)
  assert.equal(clicked?.desk, 1)
})
