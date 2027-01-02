import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs, { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createExternalGuestWatcher,
  detectExternalAgentCommand,
  externalAgentExitIsDirect,
} from '../src/external-guest.ts'
import { watch } from '../src/events.ts'
import type { Doing } from '../src/types'

const MAIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function intercept<K extends keyof typeof fs>(name: K, wrap: (orig: any) => any, action: () => void) {
  const before = fs[name]
  ;(fs as any)[name] = wrap(before)
  syncBuiltinESMExports()
  try { action() } finally { (fs as any)[name] = before; syncBuiltinESMExports() }
}

test('detectExternalAgentCommand recognizes Codex, Claude, Grok Build, DSH, OpenCode, Aider, Copilot and excludes Gemini CLI & non-work flags', () => {
  const expected: readonly [string, string][] = [
    ['codex exec "audit"', 'codex'],
    ['claude -p "review diff"', 'claude'],
    ['git diff | claude.exe --print --bare --output-format json', 'claude'],
    ['claude -c -p "write tests"', 'claude'],
    ['claude --model sonnet "fix failing tests"', 'claude'],
    ['grok -p "refactor parser"', 'grok'],
    ['grok.exe --print --model grok-4 "audit PR"', 'grok'],
    ['grok build "implement feature"', 'grok'],
    ['grok-build -p "check build"', 'grok'],
    ['dsh --profile headless "run analysis"', 'dsh'],
    ['dsh -p headless --resume sess-1', 'dsh'],
    ['npx @deepseek-ai/dsh --profile headless "fix lint"', 'dsh'],
    ['pnpm dlx @deepseek-ai/dsh@latest run "fix tests"', 'dsh'],
    ['dsh-cli "summarize repo"', 'dsh'],
    ['opencode run "add unit tests"', 'opencode'],
    ['aider --yes-always -m "fix typo in README"', 'aider'],
    ['aider --message-file prompt.txt src/app.ts', 'aider'],
    ['copilot -p "explain this stack trace"', 'copilot'],
    ['git diff | copilot --prompt="summarize"', 'copilot'],
  ]
  for (const [cmd, agent] of expected) {
    assert.equal(detectExternalAgentCommand(cmd), agent, 'expected ' + agent + ' for: ' + cmd)
    assert.equal(externalAgentExitIsDirect(cmd), true, 'expected direct exit for: ' + cmd)
  }

  const rejected = [
    // Explicitly excluded: Gemini CLI
    'gemini -p "hello"',
    'gemini.exe "fix bug"',
    'gemini --resume latest',
    // Non-work invocations for supported agents
    'claude --version',
    'claude -h',
    'claude mcp list',
    'claude doctor',
    'claude login',
    'claude --model sonnet',
    'grok --version',
    'grok --help',
    'grok sessions list',
    'grok export sess-1',
    'grok build --help',
    'grok build help',
    'grok --model grok-4',
    'dsh --version',
    'dsh --help',
    'dsh web',
    'dsh --profile web',
    'dsh -p acp',
    'npx @deepseek-ai/dsh web',
    'npx @deepseek-ai/dsh --version',
    'opencode --version',
    'opencode serve',
    'opencode web',
    'opencode run --help',
    'opencode run help',
    'aider --version',
    'aider --list-models',
    'aider src/app.ts',
    'copilot --version',
    'copilot login',
    'copilot',
    // Quoted strings & paths
    'echo "claude -p fake; grok -p fake; dsh --profile headless fake"',
    'git log --grep="grok build"',
  ]
  for (const cmd of rejected) {
    assert.equal(detectExternalAgentCommand(cmd), undefined, 'expected reject for: ' + cmd)
    assert.equal(externalAgentExitIsDirect(cmd), false, 'expected non-direct for: ' + cmd)
  }

  // Indirect exit codes still detect agent for mini guest desk, but never certify direct exit
  for (const cmd of [
    'claude -p "audit"; echo done',
    'grok -p "audit" | tee out.txt',
    'cd repo && dsh --profile headless "audit"',
    'claude -p "a"; grok -p "b"',
  ]) {
    assert.ok(detectExternalAgentCommand(cmd), 'should still detect guest: ' + cmd)
    assert.equal(externalAgentExitIsDirect(cmd), false, 'should not be direct: ' + cmd)
  }
})

test('Claude Code live JSONL sync tracks tools, thinking, compaction, sidechain exclusion, and skips subagents dir', () => {
  const root = mkdtempSync(join(tmpdir(), 'bcfa-claude-'))
  try {
    const T = Date.now()
    const proj = join(root, 'projects', '-Users-dev-repo')
    const subDir = join(proj, 'sess-1', 'subagents')
    mkdirSync(subDir, { recursive: true })

    // Distractors: nested subagent log + sidechain log
    writeFileSync(join(subDir, 'agent-sub.jsonl'), JSON.stringify({
      type: 'assistant', timestamp: new Date(T + 10).toISOString(), sessionId: 'sub',
      message: { content: [{ type: 'tool_use', name: 'WebSearch', input: { query: 'PRIVATE_SUB' } }] },
    }) + '\n')
    writeFileSync(join(proj, 'sidechain.jsonl'), JSON.stringify({
      type: 'assistant', isSidechain: true, timestamp: new Date(T + 20).toISOString(), sessionId: 'sc',
      message: { content: [{ type: 'tool_use', name: 'WebFetch', input: { url: 'PRIVATE_SC' } }] },
    }) + '\n')

    const w = createExternalGuestWatcher({ claudeHome: root })
    const req = { key: 'c1', startedAt: T, agent: 'claude' as const }
    assert.equal(w.poll([req], T + 50).get('c1')?.activity.act, 'ponder')

    const mainLog = join(proj, 'sess-1.jsonl')
    writeFileSync(mainLog, [
      { type: 'user', timestamp: new Date(T + 100).toISOString(), sessionId: 'sess-1', message: { content: 'PRIVATE_PROMPT' } },
      { type: 'assistant', timestamp: new Date(T + 120).toISOString(), sessionId: 'sess-1',
        message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'PRIVATE_PATH' } }] } },
    ].map(r => JSON.stringify(r)).join('\n') + '\n')

    const r1 = w.poll([req], T + 1200).get('c1')!
    assert.equal(r1.activity.act, 'code')
    assert.doesNotMatch(JSON.stringify(r1), /PRIVATE|sess-1/)

    appendFileSync(mainLog, JSON.stringify({
      type: 'assistant', timestamp: new Date(T + 1300).toISOString(), sessionId: 'sess-1',
      message: { content: [{ type: 'tool_use', name: 'Grep', input: { pattern: 'PRIVATE' } }] },
    }) + '\n')
    assert.equal(w.poll([req], T + 1400).get('c1')?.activity.act, 'read')

    appendFileSync(mainLog, JSON.stringify({
      type: 'system', subtype: 'compact_boundary', timestamp: new Date(T + 1500).toISOString(), sessionId: 'sess-1',
    }) + '\n')
    assert.equal(w.poll([req], T + 1600).get('c1')?.activity.act, 'compact')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Grok Build ACP updates.jsonl sync tracks thoughts, tools, compaction, and rate limits', () => {
  const root = mkdtempSync(join(tmpdir(), 'bcfa-grok-'))
  try {
    const T = Date.now()
    const sessDir = join(root, 'sessions', 'repo-slug', 'grok-uuid-1')
    mkdirSync(sessDir, { recursive: true })
    const log = join(sessDir, 'updates.jsonl')
    writeFileSync(log, [
      { timestamp: new Date(T + 50).toISOString(), sessionId: 'grok-uuid-1', update: { sessionUpdate: 'agent_thought_chunk', content: 'PRIVATE_THOUGHT' } },
      { timestamp: new Date(T + 80).toISOString(), sessionId: 'grok-uuid-1', update: { sessionUpdate: 'tool_call', kind: 'edit', title: 'PRIVATE_FILE', status: 'in_progress' } },
    ].map(r => JSON.stringify(r)).join('\n') + '\n')

    const w = createExternalGuestWatcher({ grokHome: root })
    const req = { key: 'g1', startedAt: T, agent: 'grok' as const }
    const r1 = w.poll([req], T + 200).get('g1')!
    assert.equal(r1.activity.act, 'code')
    assert.doesNotMatch(JSON.stringify(r1), /PRIVATE|grok-uuid-1/)

    appendFileSync(log, JSON.stringify({
      timestamp: new Date(T + 300).toISOString(), sessionUpdate: 'tool_call', kind: 'fetch', title: 'PRIVATE_URL',
    }) + '\n')
    assert.equal(w.poll([req], T + 400).get('g1')?.activity.act, 'web')

    appendFileSync(log, JSON.stringify({
      timestamp: new Date(T + 500).toISOString(), sessionUpdate: 'error', code: 'rate_limit_exceeded',
    }) + '\n')
    const spent = w.poll([req], T + 600).get('g1')!
    assert.equal(spent.activity.act, 'spent')
    assert.equal(spent.activity.spent?.how, 'slump')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('DeepSeek Harness (dsh) live JSONL sync and .zstd fallback', () => {
  const root = mkdtempSync(join(tmpdir(), 'bcfa-dsh-'))
  try {
    const T = Date.now()
    const sessDir = join(root, 'sessions', 'run-1')
    mkdirSync(sessDir, { recursive: true })
    // Compressed session file is ignored without error
    writeFileSync(join(sessDir, 'session.v4.jsonl.zstd'), Buffer.from([0x28, 0xb5, 0x2f, 0xfd]))

    const w = createExternalGuestWatcher({ dshHome: root })
    const req = { key: 'd1', startedAt: T, agent: 'dsh' as const }
    assert.equal(w.poll([req], T + 100).get('d1')?.activity.act, 'ponder')

    // Uncompressed JSONL event stream syncs live
    const log = join(sessDir, 'session.jsonl')
    writeFileSync(log, [
      { type: 'step/start', timestamp: new Date(T + 150).toISOString(), sessionId: 'dsh-1' },
      { type: 'tool/call', timestamp: new Date(T + 180).toISOString(), name: 'fs_read', arguments: { path: 'PRIVATE_PATH' } },
    ].map(r => JSON.stringify(r)).join('\n') + '\n')
    const r1 = w.poll([req], T + 1200).get('d1')!
    assert.equal(r1.activity.act, 'read')
    assert.doesNotMatch(JSON.stringify(r1), /PRIVATE|dsh-1/)

    appendFileSync(log, JSON.stringify({
      type: 'assistant/message', timestamp: new Date(T + 1300).toISOString(),
      message: { role: 'assistant', content: [{ type: 'tool_call', name: 'fs_write', arguments: '{}' }] },
    }) + '\n')
    assert.equal(w.poll([req], T + 1400).get('d1')?.activity.act, 'code')

    appendFileSync(log, JSON.stringify({
      type: 'assistant/message', timestamp: new Date(T + 1500).toISOString(),
      surfaceOp: { op: 'replace', start: 0, end: 10 },
      message: { role: 'assistant', content: [{ type: 'text', text: 'PRIVATE_SUMMARY' }] },
    }) + '\n')
    assert.equal(w.poll([req], T + 1600).get('d1')?.activity.act, 'compact')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('performance caches avoid redundant opens/reads for unchanged bound files, incremental appends, and unbound distractors', () => {
  const root = mkdtempSync(join(tmpdir(), 'bcfa-perf-'))
  try {
    const T = Date.now()
    const d = new Date(T)
    const day = join(root, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'))
    mkdirSync(day, { recursive: true })

    // 1. Unbound scan negative cache: distractors opened once, 0 opens on subsequent scans
    for (let i = 0; i < 5; i++) {
      writeFileSync(join(day, `desktop-${i}.jsonl`), JSON.stringify({
        timestamp: new Date(T).toISOString(), type: 'session_meta',
        payload: { source: 'vscode', originator: 'Codex Desktop', id: 'd' + i },
      }) + '\n')
    }
    const w = createExternalGuestWatcher({ codexHome: root })
    const req = { key: 'k1', startedAt: T - 100, agent: 'codex' as const }
    w.poll([req], T + 100) // populates negative cache
    let opens = 0
    intercept('openSync', orig => (...args: any[]) => { opens++; return orig(...args) }, () => {
      w.poll([req], T + 1200) // 2nd scan (> 1s later)
    })
    assert.equal(opens, 0, 'unchanged distractor files must hit negative cache with zero opens')

    // 2. Bound unchanged file: 0 opens on subsequent polls
    const cli = join(day, 'cli.jsonl')
    const head = JSON.stringify({ timestamp: new Date(T).toISOString(), type: 'session_meta', payload: { source: 'exec', originator: 'codex_exec', id: 'c1' } }) + '\n'
    const padEvt = JSON.stringify({ timestamp: new Date(T + 10).toISOString(), type: 'event_msg', payload: { type: 'patch_apply_begin', pad: 'x'.repeat(2000) } }) + '\n'
    writeFileSync(cli, head + padEvt.repeat(20)) // ~40 KiB
    assert.equal(w.poll([req], T + 2300).get('k1')?.activity.act, 'code')

    opens = 0
    intercept('openSync', orig => (...args: any[]) => { opens++; return orig(...args) }, () => {
      assert.equal(w.poll([req], T + 2650).get('k1')?.activity.act, 'code')
    })
    assert.equal(opens, 0, 'unchanged bound session must skip openSync completely')

    // 3. Bound incremental append: reads tiny head/tail probes + delta, NOT the full 40 KiB file
    appendFileSync(cli, JSON.stringify({ timestamp: new Date(T + 2700).toISOString(), type: 'event_msg', payload: { type: 'web_search_begin' } }) + '\n')
    let bytesRead = 0
    intercept('readSync', orig => (fd: number, buf: Buffer, off: number, len: number, pos: number) => {
      const n = orig(fd, buf, off, len, pos)
      bytesRead += n
      return n
    }, () => {
      assert.equal(w.poll([req], T + 2800).get('k1')?.activity.act, 'web')
    })
    assert.ok(bytesRead < 2048, `incremental append should read < 2 KiB, got ${bytesRead}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('end-to-end watch() supports Grok Build, DSH, and zero-I/O OpenCode guests with Zzz nap and nuzzle handoff', () => {
  const root = mkdtempSync(join(tmpdir(), 'bcfa-e2e-ext-'))
  const brain = join(root, 'brain')
  const grokHome = join(root, 'grok')
  const dshHome = join(root, 'dsh')
  const data = join(root, 'data')
  for (const d of [brain, grokHome, dshHome, data]) mkdirSync(d, { recursive: true })

  let now = Date.now(), step = 0, poll: (() => void) | undefined, last: Doing | undefined
  const origNow = Date.now, origInterval = globalThis.setInterval
  Date.now = () => now
  globalThis.setInterval = ((fn: () => void) => { poll = fn; return 0 as any }) as any

  const writeStep = (type: string, extra: Record<string, unknown> = {}) => {
    const dir = join(brain, MAIN_ID, '.system_generated', 'logs')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'transcript.jsonl')
    appendFileSync(file, JSON.stringify({ step_index: step++, type, status: 'DONE', created_at: new Date(now).toISOString(), ...extra }) + '\n')
    utimesSync(file, new Date(now), new Date(now))
  }

  let stop: (() => void) | undefined
  try {
    stop = watch({ brains: [brain], grokHome, dshHome, data, parallel: () => true }, d => { last = structuredClone(d) })
    const tick = (ms = 0) => { now += ms; poll!(); return last! }

    writeStep('USER_INPUT')
    tick(2000)

    // Launch Grok Build + OpenCode in parallel background tasks
    writeStep('PLANNER_RESPONSE', {
      tool_calls: [
        { name: 'run_command', args: { CommandLine: 'grok -p "PRIVATE_GROK_TASK"' } },
        { name: 'run_command', args: { CommandLine: 'opencode run "PRIVATE_OC_TASK"' } },
      ],
    })
    writeStep('GENERIC', { content: `Tool is running as a background task with task id: ${MAIN_ID}/task-1` })
    writeStep('GENERIC', { content: `Tool is running as a background task with task id: ${MAIN_ID}/task-2` })
    writeStep('PLANNER_RESPONSE', { tool_calls: [] })

    const sleeping = tick(100)
    assert.equal(sleeping.act, 'sleep')
    assert.notEqual(sleeping.persistent, true)
    const guests = sleeping.desks?.filter(d => d.guest) ?? []
    assert.equal(guests.length, 2)
    assert.doesNotMatch(JSON.stringify(sleeping), /PRIVATE/)

    // Grok writes updates.jsonl -> its mini guest updates to `code` while OpenCode stays `ponder`
    const grokRepo = join(grokHome, 'sessions', 'repo')
    const grokSess = join(grokRepo, 's-1')
    mkdirSync(grokSess, { recursive: true })
    const grokLog = join(grokSess, 'updates.jsonl')
    writeFileSync(grokLog, JSON.stringify({
      timestamp: new Date(now).toISOString(), sessionUpdate: 'tool_call', kind: 'edit', title: 'PRIVATE_FILE',
    }) + '\n')
    for (const p of [grokLog, grokSess, grokRepo]) utimesSync(p, new Date(now), new Date(now))
    const synced = tick(1100)
    const acts = (synced.desks?.filter(d => d.guest) ?? []).map(d => d.act).sort()
    assert.deepEqual(acts, ['code', 'ponder'])

    // OpenCode finishes cleanly -> retires its guest and triggers nuzzle
    writeStep('SYSTEM_MESSAGE', {
      content: `[Message] sender=${MAIN_ID}/task-2 content=Task id "${MAIN_ID}/task-2" finished with result:\nCommand exited with code 0.\n`,
    })
    const nuzzle1 = tick(100)
    assert.equal(nuzzle1.desks?.filter(d => d.guest).length, 1)
    assert.equal(nuzzle1.reactions?.some(r => r.kind === 'nuzzle'), true)

    // Grok finishes cleanly -> retires last guest and triggers nuzzle
    writeStep('SYSTEM_MESSAGE', {
      content: `[Message] sender=${MAIN_ID}/task-1 content=Task id "${MAIN_ID}/task-1" finished with result:\nCommand exited with code 0.\n`,
    })
    const nuzzle2 = tick(100)
    assert.equal(nuzzle2.desks?.filter(d => d.guest).length, 0)
    assert.equal(nuzzle2.reactions?.filter(r => r.kind === 'nuzzle').length, 2)
    assert.doesNotMatch(JSON.stringify(nuzzle2), /PRIVATE/)
  } finally {
    stop?.()
    Date.now = origNow
    globalThis.setInterval = origInterval
    rmSync(root, { recursive: true, force: true })
  }
})
