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
  const annotations = join(dir, 'annotations')
  const data = join(dir, 'data')
  mkdirSync(brain, { recursive: true })
  mkdirSync(annotations, { recursive: true })
  mkdirSync(data, { recursive: true })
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
  const writeAnnotation = (id: string, opts: { title?: string; viewMs?: number; markedUnread?: boolean; archived?: boolean }) => {
    const parts: string[] = []
    if (opts.title !== undefined) parts.push(`title:${JSON.stringify(opts.title)}`)
    if (opts.viewMs !== undefined) {
      const sec = Math.floor(opts.viewMs / 1000)
      const nanos = (opts.viewMs % 1000) * 1_000_000
      parts.push(`last_user_view_time:{seconds:${sec}  nanos:${nanos}}`)
    }
    if (opts.markedUnread !== undefined) parts.push(`marked_as_unread:${opts.markedUnread}`)
    if (opts.archived !== undefined) parts.push(`archived:${opts.archived}`)
    writeFileSync(join(annotations, id + '.pbtxt'), parts.join('  ') + '\n')
  }
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  return { dir, brain, annotations, data, logPath, writeStep, writeAnnotation, cleanup }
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

    // CHECKPOINT -> compact + summary reaction
    env.writeStep(MAIN_ID, { step_index: 1, source: 'SYSTEM', type: 'CHECKPOINT', content: 'compacted' })
    const compacted = await waitFor(get, d => d.act === 'compact')
    assert.equal(compacted.isCompacted, true)
    assert.ok(compacted.reactions?.some(r => r.kind === 'summary'))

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

test('read receipts clear unread dot when viewed, honor marked_as_unread, and leak no annotation title', async () => {
  const env = makeEnv()
  const { get, stop } = startWatch({ brains: [env.brain], data: env.data, parallel: () => true })
  try {
    const startMs = Date.now()
    env.writeAnnotation(MAIN_ID, { title: 'SECRET_ANNOTATION_TITLE_999', viewMs: startMs - 5000, markedUnread: false })
    env.writeAnnotation(OTHER_ID, { title: 'OTHER_SECRET_TITLE', viewMs: startMs - 5000, markedUnread: false })
    env.writeStep(MAIN_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'chat 1' })
    env.writeStep(OTHER_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'chat 2' })
    await waitFor(get, d => (d.desks?.length ?? 0) === 2)

    // Chat 1 finishes -> 1 unread desk
    const doneTime = new Date(Date.now() + 50)
    env.writeStep(MAIN_ID, { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'finished 1' }, doneTime)
    const withUnread = await waitFor(get, d => (d.desks?.filter(desk => desk.unread).length ?? 0) === 1, 6000)
    assert.doesNotMatch(JSON.stringify(withUnread), /SECRET_ANNOTATION_TITLE|OTHER_SECRET_TITLE/i)

    // Wait past the short ending animation (~4.4s) or update view time >= doneTime -> unread clears and desk disappears.
    env.writeAnnotation(MAIN_ID, { title: 'SECRET_ANNOTATION_TITLE_999', viewMs: doneTime.getTime() + 2000, markedUnread: false })
    await waitFor(get, d => (d.desks?.filter(desk => desk.unread).length ?? 0) === 0 && (d.desks?.length ?? 0) === 1, 7000)

    // User explicitly marks chat 1 unread even though viewMs > doneAt -> unread desk reappears.
    env.writeAnnotation(MAIN_ID, { title: 'SECRET_ANNOTATION_TITLE_999', viewMs: doneTime.getTime() + 2000, markedUnread: true })
    const marked = await waitFor(get, d => (d.desks?.filter(desk => desk.unread).length ?? 0) === 1 && (d.desks?.length ?? 0) === 2, 4000)
    assert.doesNotMatch(JSON.stringify(marked), /SECRET_ANNOTATION_TITLE/i)
  } finally {
    stop()
    env.cleanup()
  }
})

test('restart restores unread desks finished within 12 h after parallel-since and ignores chats before parallel-since', async () => {
  const env = makeEnv()
  const now = Date.now()
  const sinceDate = new Date(now - 60 * 60_000) // parallel-since = 1 hour ago
  const marker = join(env.data, 'parallel-since')
  writeFileSync(marker, '')
  utimesSync(marker, sinceDate, sinceDate)

  // Chat A: finished 30 min ago (after parallel-since, older than 10 min STALE), viewed 40 min ago -> UNREAD
  const doneA = new Date(now - 30 * 60_000)
  const pathA = env.logPath(MAIN_ID)
  writeFileSync(pathA, [
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: new Date(now - 35 * 60_000).toISOString(), content: 'a' },
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: doneA.toISOString(), content: 'done a' },
  ].map(r => JSON.stringify(r)).join('\n') + '\n')
  utimesSync(pathA, doneA, doneA)
  env.writeAnnotation(MAIN_ID, { title: 'PRIVATE_CHAT_A', viewMs: now - 40 * 60_000, markedUnread: false })

  // Chat B: finished 25 min ago, viewed 20 min ago (after done) -> READ (0 unread)
  const doneB = new Date(now - 25 * 60_000)
  const pathB = env.logPath(OTHER_ID)
  writeFileSync(pathB, [
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: new Date(now - 28 * 60_000).toISOString(), content: 'b' },
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: doneB.toISOString(), content: 'done b' },
  ].map(r => JSON.stringify(r)).join('\n') + '\n')
  utimesSync(pathB, doneB, doneB)
  env.writeAnnotation(OTHER_ID, { title: 'PRIVATE_CHAT_B', viewMs: now - 20 * 60_000, markedUnread: false })

  // Chat C: finished 2 hours ago (BEFORE parallel-since), viewed 3 hours ago -> IGNORED
  const oldId = '44444444-4444-4444-8444-444444444444'
  const doneC = new Date(now - 2 * 60 * 60_000)
  const pathC = env.logPath(oldId)
  writeFileSync(pathC, [
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: new Date(now - 130 * 60_000).toISOString(), content: 'c' },
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: doneC.toISOString(), content: 'done c' },
  ].map(r => JSON.stringify(r)).join('\n') + '\n')
  utimesSync(pathC, doneC, doneC)
  env.writeAnnotation(oldId, { title: 'PRIVATE_CHAT_C', viewMs: now - 3 * 60 * 60_000, markedUnread: false })

  const { get, stop } = startWatch({ brains: [env.brain], data: env.data, parallel: () => true })
  try {
    const restored = await waitFor(get, d => (d.desks?.length ?? 0) === 1 && d.desks?.[0]?.unread === true)
    assert.equal(restored.desks?.length, 1)
    assert.equal(restored.desks?.[0]?.unread, true)
    assert.doesNotMatch(JSON.stringify(restored), /PRIVATE_CHAT/i)

    // Now mark Chat A viewed -> unread clears to 0 desks
    env.writeAnnotation(MAIN_ID, { title: 'PRIVATE_CHAT_A', viewMs: now, markedUnread: false })
    await waitFor(get, d => (d.desks?.length ?? 0) === 0, 4000)
  } finally {
    stop()
    env.cleanup()
  }
})

test('command failure -> oops, repeat failure -> shield, retry success -> fixed without leaking command text', async () => {
  const env = makeEnv()
  const { get, stop } = startWatch({ brains: [env.brain] })
  try {
    env.writeStep(MAIN_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'run tests' })
    await waitFor(get, d => d.act === 'ponder')

    // First failure -> oops
    env.writeStep(MAIN_ID, {
      step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test -- --secret-token=XYZ123' } }],
    })
    env.writeStep(MAIN_ID, {
      step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE',
      exit_code: 1, content: 'Command exited with code 1',
    })
    const oops = await waitFor(get, d => d.reactions?.some(r => r.kind === 'oops') === true)
    assert.equal(oops.reactions?.find(r => r.kind === 'oops')?.mini, false)
    assert.doesNotMatch(JSON.stringify(oops), /secret-token|XYZ123|npm test/i)

    // Repeat failure -> shield
    env.writeStep(MAIN_ID, {
      step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test -- --secret-token=XYZ123' } }],
    })
    env.writeStep(MAIN_ID, {
      step_index: 4, source: 'MODEL', type: 'GENERIC', status: 'DONE',
      exit_code: 1, content: 'Command exited with code 1',
    })
    await waitFor(get, d => d.reactions?.some(r => r.kind === 'shield') === true)

    // Same command retried and succeeds -> fixed
    env.writeStep(MAIN_ID, {
      step_index: 5, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test -- --secret-token=XYZ123' } }],
    })
    env.writeStep(MAIN_ID, {
      step_index: 6, source: 'MODEL', type: 'GENERIC', status: 'DONE',
      exit_code: 0, content: 'Command exited with code 0',
    })
    const fixed = await waitFor(get, d => d.reactions?.some(r => r.kind === 'fixed') === true)
    assert.doesNotMatch(JSON.stringify(fixed), /secret-token|XYZ123|npm test/i)
  } finally {
    stop()
    env.cleanup()
  }
})

test('background run_command tracks task-N completion via SYSTEM_MESSAGE with mini reactions and green/red terminal', async () => {
  const env = makeEnv()
  const { get, stop } = startWatch({ brains: [env.brain] })
  try {
    env.writeStep(MAIN_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'build in bg' })
    await waitFor(get, d => d.act === 'ponder')

    // Start background task 1
    env.writeStep(MAIN_ID, {
      step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'sh scripts/build-mac.sh' } }],
    })
    env.writeStep(MAIN_ID, {
      step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE',
      content: `Tool is running as a background task with task id: ${MAIN_ID}/task-1\nTask logs are available`,
    })
    await waitFor(get, d => d.shell === 'running')

    // Task 1 fails -> shell: 'failed' + mini oops reaction
    env.writeStep(MAIN_ID, {
      step_index: 3, source: 'SYSTEM', type: 'SYSTEM_MESSAGE',
      content: `[Message] timestamp=2027-01-01T00:00:00Z sender=${MAIN_ID}/task-1 priority=MESSAGE_PRIORITY_HIGH content=Task id "${MAIN_ID}/task-1" finished with result:\nDuration: 8s\nCommand exited with code 1.\n`,
    })
    const failed = await waitFor(get, d => d.shell === 'failed' && d.reactions?.some(r => r.kind === 'oops' && r.mini) === true)
    assert.equal(failed.shell, 'failed')

    // Start background task 2 with same command -> succeeds -> shell: 'completed' + mini fixed
    env.writeStep(MAIN_ID, {
      step_index: 4, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'sh scripts/build-mac.sh' } }],
    })
    env.writeStep(MAIN_ID, {
      step_index: 5, source: 'MODEL', type: 'GENERIC', status: 'DONE',
      content: `Tool is running as a background task with task id: ${MAIN_ID}/task-2`,
    })
    await waitFor(get, d => d.shell === 'running')

    env.writeStep(MAIN_ID, {
      step_index: 6, source: 'SYSTEM', type: 'SYSTEM_MESSAGE',
      content: `[Message] timestamp=2027-01-01T00:01:00Z sender=${MAIN_ID}/task-2 priority=MESSAGE_PRIORITY_HIGH content=Task id "${MAIN_ID}/task-2" finished with result:\nDuration: 9s\nCommand exited with code 0.\n`,
    })
    const completed = await waitFor(get, d => d.shell === 'completed' && d.reactions?.some(r => r.kind === 'fixed' && r.mini) === true)
    assert.equal(completed.shell, 'completed')
  } finally {
    stop()
    env.cleanup()
  }
})

test('plan, checklist, artifact, image and browser triggers emit their reactions without setting persistent:true', async () => {
  const env = makeEnv()
  const { get, stop } = startWatch({ brains: [env.brain] })
  try {
    env.writeStep(MAIN_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'full flow' })
    await waitFor(get, d => d.act === 'ponder')

    // 1. exit_plan_mode -> blueprint
    env.writeStep(MAIN_ID, {
      step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'exit_plan_mode', args: {} }],
    })
    const bp = await waitFor(get, d => d.reactions?.some(r => r.kind === 'blueprint') === true)
    assert.notEqual(bp.persistent, true)

    // 2. enter_plan_mode -> review
    env.writeStep(MAIN_ID, {
      step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{ name: 'enter_plan_mode', args: { reason: 'check' } }],
    })
    await waitFor(get, d => d.reactions?.some(r => r.kind === 'review') === true)

    // 3. update_steps advancing done count -> checklist
    env.writeStep(MAIN_ID, {
      step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{
        name: 'update_steps',
        args: {
          steps: [
            { title: 'Step A', status: 'done' },
            { title: 'Step B', status: 'in_progress' },
          ],
        },
      }],
    })
    await waitFor(get, d => d.reactions?.some(r => r.kind === 'checklist') === true)

    // 4. write_file with ArtifactMetadata -> artifact
    env.writeStep(MAIN_ID, {
      step_index: 4, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{
        name: 'write_file',
        args: {
          Path: '/secret/artifact/report.md',
          ArtifactMetadata: { UserFacing: true, RequestFeedback: false, Summary: 'Report' },
        },
      }],
    })
    await waitFor(get, d => d.reactions?.some(r => r.kind === 'artifact') === true)

    // 5. invoke_subagent image-generator -> easel
    env.writeStep(MAIN_ID, {
      step_index: 5, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{
        name: 'invoke_subagent',
        args: { TypeName: 'image-generator', Role: 'Painter', Prompt: 'draw cat' },
      }],
    })
    await waitFor(get, d => d.reactions?.some(r => r.kind === 'easel') === true)

    // 6. invoke_subagent browser + BROWSER_HOST_FACTS -> shutter
    env.writeStep(MAIN_ID, {
      step_index: 6, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [{
        name: 'invoke_subagent',
        args: { TypeName: 'browser', Role: 'Inspector', Prompt: 'open site' },
      }],
    })
    const shutter = await waitFor(get, d => d.reactions?.some(r => r.kind === 'shutter') === true)
    const countAfterBrowser = shutter.reactions?.filter(r => r.kind === 'shutter').length ?? 0

    // SYSTEM_MESSAGE with BROWSER_HOST_FACTS also triggers shutter
    env.writeStep(MAIN_ID, {
      step_index: 7, source: 'SYSTEM', type: 'SYSTEM_MESSAGE',
      content: '<BROWSER_HOST_FACTS>latest screenshot path: /tmp/s.png</BROWSER_HOST_FACTS>',
    })
    await waitFor(get, d => (d.reactions?.filter(r => r.kind === 'shutter').length ?? 0) > countAfterBrowser)

    // SYSTEM_MESSAGE with [plan review due] also triggers review
    const reviewCount = get().reactions?.filter(r => r.kind === 'review').length ?? 0
    env.writeStep(MAIN_ID, {
      step_index: 8, source: 'SYSTEM', type: 'SYSTEM_MESSAGE',
      content: '[plan review due] please hand back to planner',
    })
    const final = await waitFor(get, d => (d.reactions?.filter(r => r.kind === 'review').length ?? 0) > reviewCount)
    assert.notEqual(final.persistent, true)
    assert.doesNotMatch(JSON.stringify(final), /\/secret\/artifact|draw cat|open site/i)
  } finally {
    stop()
    env.cleanup()
  }
})

test('archived:true in annotations clears unread red dots immediately', async () => {
  const env = makeEnv()
  const { get, stop } = startWatch({ brains: [env.brain], data: env.data, parallel: () => true })
  try {
    const startMs = Date.now()
    env.writeAnnotation(MAIN_ID, { title: 'CHAT_ARCHIVED', viewMs: startMs - 5000, markedUnread: false, archived: false })
    env.writeStep(MAIN_ID, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'hi' })
    await waitFor(get, d => d.act === 'ponder')

    env.writeStep(MAIN_ID, { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'done' }, new Date(Date.now() + 50))
    await waitFor(get, d => d.desks?.some(desk => desk.unread) === true, 6000)

    // Archive conversation -> unread clears even though viewMs < doneAt
    env.writeAnnotation(MAIN_ID, { title: 'CHAT_ARCHIVED', viewMs: startMs - 5000, markedUnread: true, archived: true })
    await waitFor(get, d => (d.desks?.filter(desk => desk.unread).length ?? 0) === 0, 4000)
  } finally {
    stop()
    env.cleanup()
  }
})
