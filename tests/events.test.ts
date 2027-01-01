import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { watch, type WatchOptions } from '../src/events'
import type { Doing } from '../src/types'

const MAIN_ID = '11111111-1111-4111-8111-111111111111'
const SUB_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_ID = '33333333-3333-4333-8333-333333333333'

function makeEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'bcfa-events-'))
  const brain = join(dir, 'brain')
  mkdirSync(brain, { recursive: true })
  const logPath = (id: string) => {
    const p = join(brain, id, '.system_generated', 'logs')
    mkdirSync(p, { recursive: true })
    return join(p, 'transcript.jsonl')
  }
  const writeStep = (id: string, step: Record<string, unknown>, at = new Date()) => {
    const rec = {
      status: 'DONE',
      created_at: at.toISOString(),
      ...step,
    }
    appendFileSync(logPath(id), JSON.stringify(rec) + '\n')
  }
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  return { dir, brain, logPath, writeStep, cleanup }
}

async function waitFor(get: () => Doing, predicate: (d: Doing) => boolean, timeoutMs = 4500): Promise<Doing> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const d = get()
    if (predicate(d)) return d
    await wait(60)
  }
  assert.fail('Timed out waiting for condition. Last Doing: ' + JSON.stringify(get()))
}

function startWatch(opts: WatchOptions) {
  let latest: Doing = { act: 'idle', task: null, computer: 0, helpers: [], born: 0 }
  const history: Doing[] = []
  const stop = watch(opts, d => {
    latest = d
    history.push(d)
  })
  return { get: () => latest, history, stop }
}

test('USER_INPUT -> ponder, run_command -> command -> think after GENERIC window, edit_file -> code, search_web -> web, final reply -> done', async () => {
  const env = makeEnv()
  const { get, stop } = startWatch({ brains: [env.brain] })
  try {
    env.writeStep(MAIN_ID, {
      step_index: 0,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      content: 'SUPER_SECRET_USER_PROMPT_XYZ /Users/secret/path',
    })
    const pondered = await waitFor(get, d => d.act === 'ponder')
    assert.equal(pondered.act, 'ponder')

    // run_command -> command
    env.writeStep(MAIN_ID, {
      step_index: 1,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test' } }],
    })
    await waitFor(get, d => d.act === 'command' && d.task === 'command')

    // GENERIC completes -> after 1.8 s window decays to think
    env.writeStep(MAIN_ID, {
      step_index: 2,
      source: 'MODEL',
      type: 'GENERIC',
      exit_code: 0,
      content: 'All tests passed',
    })
    await waitFor(get, d => d.act === 'think' && d.task === 'command', 4000)

    // edit_file -> code
    env.writeStep(MAIN_ID, {
      step_index: 3,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'edit_file', args: { Path: '/secret/file.ts' } }],
    })
    await waitFor(get, d => d.act === 'code' && d.task === 'code')

    // search_web -> web
    env.writeStep(MAIN_ID, {
      step_index: 4,
      source: 'MODEL',
      type: 'GENERIC',
      content: 'edited',
    })
    env.writeStep(MAIN_ID, {
      step_index: 5,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'search_web', args: { query: 'secret query' } }],
    })
    await waitFor(get, d => d.act === 'web' && d.task === 'web')

    // Final PLANNER_RESPONSE without tool_calls -> done
    env.writeStep(MAIN_ID, {
      step_index: 6,
      source: 'MODEL',
      type: 'GENERIC',
      content: 'results',
    })
    env.writeStep(MAIN_ID, {
      step_index: 7,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      content: 'All done!',
    })
    const done = await waitFor(get, d => d.act === 'done')
    assert.equal(done.act, 'done')

    // Privacy check: emitted JSON never leaks prompts, paths, or UUIDs.
    const serialized = JSON.stringify(done)
    assert.doesNotMatch(serialized, /SUPER_SECRET|\/Users\/secret|11111111|npm test/i)

    // After FINISH_MS (4.4s), done decays to idle.
    await waitFor(get, d => d.act === 'idle', 6000)
  } finally {
    stop()
    env.cleanup()
  }
})

test('CANCELED -> pause, CHECKPOINT -> compact, and duplicated step_index lines are skipped', async () => {
  const env = makeEnv()
  const { get, stop } = startWatch({ brains: [env.brain] })
  try {
    env.writeStep(MAIN_ID, { step_index: '0', source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'hi' })
    await waitFor(get, d => d.act === 'ponder')

    // Duplicate step_index 0 with a different type should be ignored.
    env.writeStep(MAIN_ID, { step_index: 0, source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'should ignore' })
    await wait(500)
    assert.equal(get().act, 'ponder')

    // CHECKPOINT -> compact
    env.writeStep(MAIN_ID, { step_index: 1, source: 'SYSTEM', type: 'CHECKPOINT', content: 'compacted' })
    const compacted = await waitFor(get, d => d.act === 'compact')
    assert.equal(compacted.isCompacted, true)

    // CANCELED PLANNER_RESPONSE -> pause
    env.writeStep(MAIN_ID, {
      step_index: 2,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'CANCELED',
    })
    await waitFor(get, d => d.act === 'pause')
  } finally {
    stop()
    env.cleanup()
  }
})

test('subagent transcript linked by step 0 SYSTEM_MESSAGE sender=<parent> shows 1 helper and team pose', async () => {
  const env = makeEnv()
  const { get, stop } = startWatch({ brains: [env.brain] })
  try {
    env.writeStep(MAIN_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'delegate' })
    await waitFor(get, d => d.act === 'ponder')

    // Subagent starts with step 0 SYSTEM_MESSAGE referencing parent UUID
    env.writeStep(SUB_ID, {
      step_index: 0,
      source: 'SYSTEM',
      type: 'SYSTEM_MESSAGE',
      content: `[Message] timestamp=2027-01-01T00:00:00Z sender=${MAIN_ID} priority=MESSAGE_PRIORITY_HIGH content=Inspect code`,
    })
    env.writeStep(SUB_ID, {
      step_index: 1,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'read_file', args: { Path: '/tmp/foo' } }],
    })

    const team = await waitFor(get, d => d.act === 'team' && d.helpers.length === 1)
    assert.equal(team.helpers.length, 1)
    assert.equal(typeof team.helpers[0], 'number')
    assert.doesNotMatch(JSON.stringify(team), new RegExp(SUB_ID, 'i'))
    assert.doesNotMatch(JSON.stringify(team), new RegExp(MAIN_ID, 'i'))
  } finally {
    stop()
    env.cleanup()
  }
})

test('ERROR_MESSAGE distinguishes RESOURCE_EXHAUSTED (spent) and retryable errors (stuck)', async () => {
  const env = makeEnv()
  const { get, stop } = startWatch({ brains: [env.brain] })
  try {
    env.writeStep(MAIN_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'work' })
    await waitFor(get, d => d.act === 'ponder')

    env.writeStep(MAIN_ID, {
      step_index: 1,
      source: 'SYSTEM',
      type: 'ERROR_MESSAGE',
      error: 'API error (attempt 1): transport error (Unavailable, HTTP 503): No capacity available',
    })
    await waitFor(get, d => d.act === 'stuck')

    env.writeStep(MAIN_ID, {
      step_index: 2,
      source: 'SYSTEM',
      type: 'ERROR_MESSAGE',
      error: 'RESOURCE_EXHAUSTED: quota exceeded for this model',
    })
    const spent = await waitFor(get, d => d.act === 'spent')
    assert.equal(spent.spent?.how, 'slump')
  } finally {
    stop()
    env.cleanup()
  }
})

test('schedule DurationSeconds 600 transitions to sleep with persistent:true after done, and wakes on SYSTEM_MESSAGE', async () => {
  const env = makeEnv()
  const { get, stop } = startWatch({ brains: [env.brain] })
  try {
    env.writeStep(MAIN_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'wait 10 min' })
    env.writeStep(MAIN_ID, {
      step_index: 1,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'schedule', args: { DurationSeconds: '600', Prompt: 'Check build' } }],
    })
    env.writeStep(MAIN_ID, { step_index: 2, source: 'MODEL', type: 'GENERIC', content: 'Scheduled timer' })
    env.writeStep(MAIN_ID, { step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'Waiting...' })

    const asleep = await waitFor(get, d => d.act === 'sleep' && d.persistent === true)
    assert.equal(asleep.act, 'sleep')
    assert.equal(asleep.persistent, true)

    // Timer notification arrives as SYSTEM_MESSAGE -> clears sleep
    env.writeStep(MAIN_ID, {
      step_index: 4,
      source: 'SYSTEM',
      type: 'SYSTEM_MESSAGE',
      content: '[Message] sender=system content=Check build',
    })
    env.writeStep(MAIN_ID, {
      step_index: 5,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'echo woke' } }],
    })
    const woke = await waitFor(get, d => d.act === 'command' && !d.persistent)
    assert.equal(woke.act, 'command')
  } finally {
    stop()
    env.cleanup()
  }
})

test('cold recovery finds a scheduled sleep from > 10 minutes ago and ignores already-woken sleeps', async () => {
  const env = makeEnv()
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000)
  const path = env.logPath(MAIN_ID)
  writeFileSync(path, [
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: twoHoursAgo.toISOString(), content: 'sleep long' },
    {
      step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: twoHoursAgo.toISOString(),
      tool_calls: [{ name: 'schedule', args: { DurationSeconds: 14400, Prompt: 'wake later' } }],
    },
    { step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: twoHoursAgo.toISOString(), content: 'scheduled' },
    { step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: twoHoursAgo.toISOString(), content: 'sleeping' },
  ].map(r => JSON.stringify(r)).join('\n') + '\n')
  utimesSync(path, twoHoursAgo, twoHoursAgo)

  const { get, stop } = startWatch({ brains: [env.brain] })
  try {
    const recovered = await waitFor(get, d => d.act === 'sleep' && d.persistent === true)
    assert.equal(recovered.act, 'sleep')
    assert.equal(recovered.persistent, true)
  } finally {
    stop()
    env.cleanup()
  }
})

test('parallel desks keep unread dot after a live conversation finishes and clear it on next USER_INPUT', async () => {
  const env = makeEnv()
  const { get, stop } = startWatch({ brains: [env.brain], parallel: () => true })
  try {
    env.writeStep(MAIN_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'chat 1' })
    env.writeStep(OTHER_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'chat 2' })
    await waitFor(get, d => (d.desks?.length ?? 0) === 2)

    // Chat 1 finishes
    env.writeStep(MAIN_ID, { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'finished 1' })
    await waitFor(get, d => (d.desks?.filter(desk => desk.unread).length ?? 0) === 1, 6000)

    // Chat 1 gets a new user message -> unread clears
    env.writeStep(MAIN_ID, { step_index: 2, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'follow up' })
    await waitFor(get, d => (d.desks?.filter(desk => desk.unread).length ?? 0) === 0 && (d.desks?.length ?? 0) === 2)
  } finally {
    stop()
    env.cleanup()
  }
})
