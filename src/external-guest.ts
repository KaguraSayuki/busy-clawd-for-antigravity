import { closeSync, fstatSync, lstatSync, readSync, readdirSync, type Stats } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { openChecked, plainDirectory, plainFile } from './checked-reader.ts'
import type { Act, Activity, OwnWork, Spent } from './types'

const TAIL = 512 * 1024
const FIRST_LINE_MAX = 32 * 1024
const HEAD_CHECK_MAX = 1024
const TAIL_CHECK_MAX = 64
const META_CACHE_MAX = 512
const STALE = 10 * 60_000
const SCAN_MS = 1000

export type ExternalAgentId = 'codex' | 'claude' | 'grok' | 'dsh' | 'opencode' | 'aider' | 'copilot'
export type ExternalGuestHomes = {
  codexHome?: string
  claudeHome?: string
  grokHome?: string
  dshHome?: string
}
export type ExternalGuestRequest = { key: string; startedAt: number; agent: ExternalAgentId }
export type ExternalGuestResult = { activity: Activity; latest: number }

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields => value && typeof value === 'object' ? value as Fields : {}
const str = (value: unknown) => typeof value === 'string' ? value : ''
const parse = (line: string): Fields => {
  try { return fields(JSON.parse(line)) } catch { return {} }
}

// Recognize literal, simple commands. Never expand variables or evaluate shell text.
function commandList(s: string) {
  s = s.replace(/\r\n?/g, '\n')
  const commands: string[][] = []
  let args: string[] = [], word: string | undefined, quote = ''
  let ambiguous = false, redirect = false, heredoc = ''
  const stops: { delimiter: string; stripTabs: boolean }[] = []
  const flush = () => {
    if (word === undefined) return
    if (heredoc) stops.push({ delimiter: word, stripTabs: heredoc === '<<-' })
    else if (!redirect) args.push(word)
    word = undefined
    redirect = false
    heredoc = ''
  }
  const finish = () => {
    flush()
    if (args.length) commands.push(args)
    args = []
  }
  const redir = /(?:&>>?|>>?|<<-?|<)(?:&(?:\d+|-))?/y
  for (let i = 0; i < s.length; i++) {
    const c = s[i], n = s[i + 1]
    if (quote && c === quote) {
      if (quote === "'" && n === "'") { word += "'"; i++ }
      else quote = ''
    } else if (quote !== "'" && (c === '`' || (c === '\\' && n &&
        (quote ? /["\n]/ : /[\s"'|&;<>#]/).test(n)))) {
      if (!n) return
      if (n !== '\n') word = (word ?? '') + n
      i++
    } else if (quote) {
      word += c
    } else if (c === '"' || c === "'") {
      word ??= ''
      quote = c
    } else if (word === undefined && c === '@' && (n === '"' || n === "'") && s[i + 2] === '\n') {
      const end = s.indexOf('\n' + n + '@', i + 2)
      if (end < 0) return
      word = '\0'
      i = end + 2
    } else if (word === undefined && c === '<' && n === '#') {
      const end = s.indexOf('#>', i + 2)
      if (end < 0) return
      i = end + 1
    } else if (word === undefined && c === '#') {
      while (i + 1 < s.length && s[i + 1] !== '\n') i++
    } else if (c === '>' || c === '<' || (c === '&' && n === '>')) {
      if (word && /^(\d+|\*)$/.test(word)) word = undefined
      flush()
      redir.lastIndex = i
      const op = redir.exec(s)![0]
      i = redir.lastIndex - 1
      redirect = !/&(\d+|-)$/.test(op)
      heredoc = op.startsWith('<<') ? op : ''
    } else if ('\n;|&'.includes(c)) {
      flush()
      if (redirect) return
      if ((c === '&' || c === '|') && c === n) { ambiguous = true; i++ }
      else if (c === '&' && args.length) ambiguous = true
      finish()
      if (c === '\n') {
        for (const stop of stops) {
          do {
            const start = i + 1, end = s.indexOf('\n', start)
            i = end < 0 ? s.length : end
            const line = s.slice(start, i)
            if ((stop.stripTabs ? line.replace(/^\t+/, '') : line) === stop.delimiter) break
            if (end < 0) return
          } while (true)
        }
        stops.length = 0
      }
    } else if (/\s/.test(c)) flush()
    else word = (word ?? '') + c
  }
  finish()
  if (!quote && !redirect && !stops.length) return { commands, ambiguous }
}

function unwrapCommand(a: string[]): { bin: string; rest: string[] } | undefined {
  let i = 0
  const assignments = () => { while (/^[A-Za-z_]\w*=/.test(a[i] ?? '')) i++ }
  assignments()
  if (a[i]?.toLowerCase() === 'call') i++
  if (a[i] === 'env' || a[i] === '/usr/bin/env') {
    i++
    while (a[i]?.startsWith('-')) {
      const flag = a[i++]
      if (flag === '--') break
      if (['-u', '--unset', '-C', '--chdir'].includes(flag)) i++
      else if (!/^(?:-i|--ignore-environment|-|--(?:unset|chdir)=.+|-[uC].+)$/.test(flag)) return
    }
    assignments()
  }
  const exe = (a[i++] ?? '').replace(/\\/g, '/')
  if (!exe || /^[\w+.-]+:\/\//.test(exe) || exe.endsWith('/')) return
  return { bin: basename(exe), rest: a.slice(i) }
}

// --- Per-agent command classifiers ---

const CODEX_BIN_RE = /^codex(?:\.exe|\.cmd|\.bat|\.ps1)?$/i
const CODEX_NON_WORK = new Set([
  'plugin', 'login', 'logout', 'mcp', 'mcp-server', 'features', 'completion',
  'cloud', 'debug', 'app', 'app-server', 'sandbox', 'help', 'execpolicy',
  'agents', 'archive', 'unarchive', 'delete', 'doctor', 'queue', 'remote-control',
  'update', 'apply', 'migrate-rollouts', 'migrate-nfs-db', 'exec-server',
])
const CODEX_FLAGS_WITH_VALUE = new Set([
  '-m', '--model', '-c', '--config', '-C', '--cd', '-p', '--profile',
  '-s', '--sandbox', '-a', '--ask-for-approval', '-o', '--output-last-message',
  '--output-schema', '-i', '--image', '--add-dir', '--color', '--local-provider',
  '--enable', '--disable', '--remote', '--remote-auth-token-env', '--cyber-access-program',
  '--env', '--thread-source',
])
const CODEX_SWITCHES = new Set([
  '--search', '--oss', '--full-auto', '--no-alt-screen', '--no-daemon',
  '--worktree', '--cloud',
  '--dangerously-bypass-approvals-and-sandbox', '--yolo', '--strict-config',
  '--dangerously-bypass-hook-trust', '--approve-for-me', '--not-so-yolo',
])

function codexWorkArgv(a: string[]): boolean {
  const u = unwrapCommand(a)
  if (!u || !CODEX_BIN_RE.test(u.bin)) return false
  const rest = u.rest
  let action = '', execSubcommand = false
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i]
    if (t === '--') return !!action || !!rest[i + 1]
    if (/^-[hV]/.test(t) || t === '--help' || t === '--version') return false
    if (CODEX_FLAGS_WITH_VALUE.has(t)) {
      if (++i >= rest.length || /^--?[^-]/.test(rest[i])) return false
    } else if (t.includes('=') && CODEX_FLAGS_WITH_VALUE.has(t.split('=', 1)[0])) {
      continue
    } else if (t.startsWith('-') && t !== '-') {
      if (!action && !CODEX_SWITCHES.has(t) && !/^-[mcCpsaoi].+/.test(t)) return false
    } else if (!action) {
      if (!t || CODEX_NON_WORK.has(t.toLowerCase())) return false
      action = t
      execSubcommand = t === 'exec' || t === 'e'
    } else if (execSubcommand) {
      if (t === 'help') return false
      execSubcommand = false
    }
  }
  return !!action
}

const CLAUDE_BIN_RE = /^claude(?:\.exe|\.cmd|\.bat|\.ps1)?$/i
const CLAUDE_NON_WORK = new Set([
  'mcp', 'config', 'doctor', 'update', 'upgrade', 'install', 'login', 'logout',
  'auth', 'setup-token', 'migrate-installer', 'plugin', 'plugins', 'agents',
  'remote-control', 'help', 'version', 'telemetry', 'sessions',
])
const CLAUDE_FLAGS_WITH_VALUE = new Set([
  '--model', '--output-format', '--input-format', '--permission-mode', '--max-turns',
  '--max-budget-usd', '--fallback-model', '--system-prompt', '--append-system-prompt',
  '--system-prompt-file', '--append-system-prompt-file', '--allowedTools', '--allowed-tools',
  '--disallowedTools', '--disallowed-tools', '--tools', '--mcp-config', '--settings',
  '--setting-sources', '--add-dir', '--session-id', '--agent', '--agents', '--betas',
  '--json-schema', '--plugin-dir', '--effort', '--from-pr', '--permission-prompt-tool',
])

function claudeWorkArgv(a: string[]): boolean {
  const u = unwrapCommand(a)
  if (!u || !CLAUDE_BIN_RE.test(u.bin)) return false
  const rest = u.rest
  let hasWork = false
  let firstPos = true
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i]
    if (t === '--') return hasWork || !!rest[i + 1]
    if (/^-[hVv]/.test(t) || t === '--help' || t === '--version') return false
    if (t === '-p' || t === '--print' || t === '-c' || t === '--continue') {
      hasWork = true
    } else if (t === '-r' || t === '--resume') {
      hasWork = true
      if (i + 1 < rest.length && !rest[i + 1].startsWith('-')) i++
    } else if (t.startsWith('--resume=')) {
      hasWork = true
    } else if (CLAUDE_FLAGS_WITH_VALUE.has(t)) {
      if (++i >= rest.length) return false
    } else if (t.includes('=') && CLAUDE_FLAGS_WITH_VALUE.has(t.split('=', 1)[0])) {
      continue
    } else if (t.startsWith('-') && t !== '-') {
      continue
    } else {
      if (firstPos && CLAUDE_NON_WORK.has(t.toLowerCase())) return false
      firstPos = false
      hasWork = true
    }
  }
  return hasWork
}

const GROK_BIN_RE = /^grok(?:-build)?(?:\.exe|\.cmd|\.bat|\.ps1)?$/i
const GROK_NON_WORK = new Set([
  'sessions', 'export', 'import', 'login', 'logout', 'auth', 'config', 'mcp',
  'doctor', 'update', 'upgrade', 'help', 'version', 'plugin', 'plugins',
  'agents', 'completion', 'acp',
])
const GROK_FLAGS_WITH_VALUE = new Set([
  '-m', '--model', '-C', '--cd', '--cwd', '--dir', '--config', '--output-format',
  '--max-turns', '--permission-mode', '--base-url', '--api-key', '--system-prompt',
  '--add-dir', '--session',
])

function grokWorkArgv(a: string[]): boolean {
  const u = unwrapCommand(a)
  if (!u || !GROK_BIN_RE.test(u.bin)) return false
  const rest = u.rest
  let hasWork = false
  let firstPos = true
  let afterBuild = false
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i]
    if (t === '--') return hasWork || !!rest[i + 1]
    if (/^-[hVv]/.test(t) || t === '--help' || t === '--version') return false
    if (t === '-p' || t === '--print' || t === '--prompt' || t === '-c' || t === '--continue') {
      hasWork = true
    } else if (t.startsWith('--prompt=')) {
      hasWork = true
    } else if (t === '-r' || t === '--resume') {
      hasWork = true
      if (i + 1 < rest.length && !rest[i + 1].startsWith('-')) i++
    } else if (t.startsWith('--resume=')) {
      hasWork = true
    } else if (GROK_FLAGS_WITH_VALUE.has(t)) {
      if (++i >= rest.length) return false
    } else if (t.includes('=') && GROK_FLAGS_WITH_VALUE.has(t.split('=', 1)[0])) {
      continue
    } else if (t.startsWith('-') && t !== '-') {
      continue
    } else if (firstPos) {
      firstPos = false
      const lower = t.toLowerCase()
      if (GROK_NON_WORK.has(lower)) return false
      if (lower === 'build') { afterBuild = true; continue }
      hasWork = true
    } else if (afterBuild) {
      if (t.toLowerCase() === 'help') return false
      afterBuild = false
      hasWork = true
    } else {
      hasWork = true
    }
  }
  return hasWork
}

const DSH_BIN_RE = /^dsh(?:-cli)?(?:\.exe|\.cmd|\.bat|\.ps1)?$/i
const PKG_RUNNER_RE = /^(?:npx|pnpx|bunx)(?:\.exe|\.cmd|\.bat|\.ps1)?$/i
const PNPM_NPM_RE = /^(?:pnpm|npm)(?:\.exe|\.cmd|\.bat|\.ps1)?$/i
const DSH_PKG_RE = /^@deepseek-ai\/dsh(?:@[^\s]+)?$/i
const DSH_NON_WORK = new Set([
  'web', 'acp', 'serve', 'server', 'ui', 'login', 'logout', 'auth', 'config',
  'plugin', 'plugins', 'doctor', 'update', 'upgrade', 'help', 'version', 'sessions',
])
const DSH_NON_WORK_PROFILES = new Set(['web', 'acp', 'serve', 'server', 'ui'])
const DSH_FLAGS_WITH_VALUE = new Set([
  '--model', '-m', '--cwd', '-C', '--config', '-c', '--session', '--output',
  '-o', '--format', '--max-steps', '--max-turns', '--root',
])

function unwrapDshArgs(a: string[]): string[] | undefined {
  const u = unwrapCommand(a)
  if (!u) return
  if (DSH_BIN_RE.test(u.bin)) return u.rest
  let rest: string[] | undefined
  if (PKG_RUNNER_RE.test(u.bin)) {
    rest = u.rest
  } else if (PNPM_NPM_RE.test(u.bin) && (u.rest[0] === 'dlx' || u.rest[0] === 'exec')) {
    rest = u.rest.slice(1)
  }
  if (!rest) return
  let i = 0
  while (i < rest.length && rest[i].startsWith('-')) {
    const f = rest[i++]
    if (f === '--') break
    if (['-p', '--package', '--registry', '--cache'].includes(f)) i++
  }
  if (!rest[i] || !DSH_PKG_RE.test(rest[i])) return
  return rest.slice(i + 1)
}

function dshWorkArgv(a: string[]): boolean {
  const rest = unwrapDshArgs(a)
  if (!rest) return false
  let hasWork = false
  let firstPos = true
  let workSub = false
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i]
    if (t === '--') return hasWork || !!rest[i + 1]
    if (/^-[hVv]/.test(t) || t === '--help' || t === '--version') return false
    if (t === '--profile' || t === '-p') {
      const val = rest[++i]?.toLowerCase()
      if (!val || DSH_NON_WORK_PROFILES.has(val)) return false
      if (val === 'headless' || val === 'cli' || val === 'run' || val === 'exec') hasWork = true
    } else if (t.startsWith('--profile=')) {
      const val = t.slice('--profile='.length).toLowerCase()
      if (!val || DSH_NON_WORK_PROFILES.has(val)) return false
      if (val === 'headless' || val === 'cli' || val === 'run' || val === 'exec') hasWork = true
    } else if (t === '-r' || t === '--resume') {
      if (++i >= rest.length || rest[i].startsWith('-')) return false
      hasWork = true
    } else if (t.startsWith('--resume=')) {
      hasWork = true
    } else if (DSH_FLAGS_WITH_VALUE.has(t)) {
      if (++i >= rest.length) return false
    } else if (t.includes('=') && DSH_FLAGS_WITH_VALUE.has(t.split('=', 1)[0])) {
      continue
    } else if (t.startsWith('-') && t !== '-') {
      continue
    } else if (firstPos) {
      firstPos = false
      const lower = t.toLowerCase()
      if (DSH_NON_WORK.has(lower)) return false
      if (lower === 'headless' || lower === 'run' || lower === 'exec') workSub = true
      hasWork = true
    } else if (workSub) {
      if (t.toLowerCase() === 'help') return false
      workSub = false
      hasWork = true
    } else {
      hasWork = true
    }
  }
  return hasWork
}

const OPENCODE_BIN_RE = /^opencode(?:\.exe|\.cmd|\.bat|\.ps1)?$/i
const OPENCODE_FLAGS_WITH_VALUE = new Set(['-m', '--model', '-f', '--file', '--agent', '--format', '-s', '--session', '--title', '--attach', '--dir'])

function opencodeWorkArgv(a: string[]): boolean {
  const u = unwrapCommand(a)
  if (!u || !OPENCODE_BIN_RE.test(u.bin)) return false
  const rest = u.rest
  let inRun = false, hasArg = false
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i]
    if (t === '--') return inRun && (hasArg || !!rest[i + 1])
    if (/^-[hVv]/.test(t) || t === '--help' || t === '--version') return false
    if (OPENCODE_FLAGS_WITH_VALUE.has(t)) {
      if (++i >= rest.length) return false
    } else if (t.includes('=') && OPENCODE_FLAGS_WITH_VALUE.has(t.split('=', 1)[0])) {
      continue
    } else if (t.startsWith('-') && t !== '-') {
      continue
    } else if (!inRun) {
      if (t.toLowerCase() !== 'run') return false
      inRun = true
    } else {
      if (!hasArg && t.toLowerCase() === 'help') return false
      hasArg = true
    }
  }
  return inRun && hasArg
}

const AIDER_BIN_RE = /^aider(?:\.exe|\.cmd|\.bat|\.ps1)?$/i
const AIDER_NON_WORK_FLAGS = new Set([
  '--help', '--version', '--list-models', '--check-update', '--just-check-update',
  '--show-model-warnings', '--show-repo-map', '--show-prompts',
])

function aiderWorkArgv(a: string[]): boolean {
  const u = unwrapCommand(a)
  if (!u || !AIDER_BIN_RE.test(u.bin)) return false
  const rest = u.rest
  let hasMessage = false
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i]
    if (t === '--') break
    if (/^-[hV]/.test(t) || AIDER_NON_WORK_FLAGS.has(t)) return false
    if (t === '-m' || t === '--message' || t === '--message-file') {
      if (++i >= rest.length) return false
      hasMessage = true
    } else if (t.startsWith('--message=') || t.startsWith('--message-file=')) {
      hasMessage = true
    }
  }
  return hasMessage
}

const COPILOT_BIN_RE = /^copilot(?:\.exe|\.cmd|\.bat|\.ps1)?$/i
const COPILOT_NON_WORK = new Set(['login', 'logout', 'auth', 'config', 'help', 'version', 'update'])

function copilotWorkArgv(a: string[]): boolean {
  const u = unwrapCommand(a)
  if (!u || !COPILOT_BIN_RE.test(u.bin)) return false
  const rest = u.rest
  let hasPrompt = false
  let firstPos = true
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i]
    if (t === '--') return hasPrompt
    if (/^-[hVv]/.test(t) || t === '--help' || t === '--version') return false
    if (t === '-p' || t === '--prompt') {
      hasPrompt = true
      if (i + 1 < rest.length && !rest[i + 1].startsWith('-')) i++
    } else if (t.startsWith('--prompt=')) {
      hasPrompt = true
    } else if (t.startsWith('-') && t !== '-') {
      continue
    } else if (firstPos) {
      firstPos = false
      if (COPILOT_NON_WORK.has(t.toLowerCase())) return false
    }
  }
  return hasPrompt
}

const CLASSIFIERS: readonly { id: ExternalAgentId; match: (a: string[]) => boolean }[] = [
  { id: 'codex', match: codexWorkArgv },
  { id: 'claude', match: claudeWorkArgv },
  { id: 'grok', match: grokWorkArgv },
  { id: 'dsh', match: dshWorkArgv },
  { id: 'opencode', match: opencodeWorkArgv },
  { id: 'aider', match: aiderWorkArgv },
  { id: 'copilot', match: copilotWorkArgv },
]

function detectArgv(a: string[]): ExternalAgentId | undefined {
  for (const c of CLASSIFIERS) if (c.match(a)) return c.id
  return undefined
}

export function detectExternalAgentCommand(commandLine: string): ExternalAgentId | undefined {
  const cmds = commandList(commandLine)?.commands
  if (!cmds) return
  for (let i = cmds.length - 1; i >= 0; i--) {
    const agent = detectArgv(cmds[i])
    if (agent) return agent
  }
}

export function externalAgentExitIsDirect(commandLine: string): boolean {
  const parsed = commandList(commandLine)
  if (!parsed || parsed.ambiguous) return false
  const a = parsed.commands
  return !!a.length && !!detectArgv(a[a.length - 1]) && !a.slice(0, -1).some(cmd => !!detectArgv(cmd))
}

export function isCodexWorkCommand(commandLine: string): boolean {
  return commandList(commandLine)?.commands.some(codexWorkArgv) ?? false
}

export function codexExitIsDirect(commandLine: string): boolean {
  const parsed = commandList(commandLine)
  if (!parsed || parsed.ambiguous) return false
  const a = parsed.commands
  return !!a.length && codexWorkArgv(a[a.length - 1]) && !a.slice(0, -1).some(codexWorkArgv)
}

// --- Shared tool classification & session state ---

function classifyToolName(name: string, namespace?: unknown): OwnWork | 'team' {
  const ns = str(namespace)
  if (/cua_repl/.test(ns) || /web[_. -]?(search|run|fetch)|browser|image_query|literature_search|cua_repl|webfetch|websearch/i.test(name)) return 'web'
  if (name === 'send_message_to_user_async') return 'reply'
  if (/^(task|agent|subagent|team|send_message|send_input|spawn_agent|collab)/i.test(name) || /agent|send_message|send_input/i.test(name)) return 'team'
  if (/apply_patch|edit|write|create_file|replace_file|patch|filechange|notebookedit|fs_write|fs_edit/i.test(name)) return 'code'
  if (/read|search|list|get_|find|view|grep|glob|ls$|imageview|fs_read/i.test(name)) return 'read'
  return 'command'
}

type SessionTrack = {
  path: string
  offset: number
  size: number
  inode: number
  mtime: number
  createdAt: number
  latest: number
  act: Act
  task: OwnWork | null
  computer: number
  until: number
  active: boolean
  spent?: Spent
}

function makeHelpers(t: SessionTrack, time: number) {
  const show = (act: Act, duration = 0) => {
    t.act = act
    t.until = duration ? time + duration : 0
    t.active = !['idle', 'pause', 'done', 'lost', 'spent'].includes(act)
    if (t.active) delete t.spent
  }
  const work = (act: OwnWork | 'team', finished = false) => {
    if (act !== 'team') t.task = act
    show(act, finished ? 1800 : 0)
  }
  return { show, work }
}

// --- Codex CLI record consumer ---

function consumeCodexRecord(t: SessionTrack, record: Fields, now: number): number | undefined {
  if (record.type !== 'response_item' && record.type !== 'event_msg' && record.type !== 'compacted') return
  const p = fields(record.payload)
  const kind = str(p.type)
  if (record.type !== 'compacted' && !kind) return
  const time = Date.parse(str(record.timestamp))
  if (!Number.isFinite(time) || time < t.createdAt || now - time > STALE) return
  if (time > now) return time
  t.latest = Math.max(t.latest, time)
  const { show, work } = makeHelpers(t, time)

  if (record.type === 'compacted' || kind === 'compaction' || kind === 'context_compacted') {
    show('compact', 3000)
    return
  }
  if (record.type === 'response_item') {
    switch (kind) {
      case 'message':
        if (p.role === 'assistant') work('reply')
        else if (p.role === 'user' && !t.active) show('ponder')
        break
      case 'reasoning':
        if (!(t.until > time && (t.act === 'compact' || t.act === t.task))) show(t.task ? 'think' : 'ponder')
        break
      case 'web_search_call':
        work('web', true)
        break
      case 'function_call':
      case 'custom_tool_call': {
        const name = str(p.name)
        const nested = name === 'exec' ? /\btools\.([\w]+)/.exec(str(p.input))?.[1] : undefined
        work(classifyToolName(nested ?? name, p.namespace))
        break
      }
      case 'function_call_output':
      case 'custom_tool_call_output':
        if (t.active && t.act !== 'compact') t.until = time + 1800
        break
    }
    return
  }
  if (record.type !== 'event_msg') return
  switch (kind) {
    case 'task_started':
    case 'turn_started':
      t.task = null
      t.computer = (t.computer + 1) % 5
      show('ponder')
      break
    case 'user_message':
      show('ponder')
      break
    case 'agent_message':
      work('reply')
      break
    case 'agent_reasoning':
      if (!(t.until > time && (t.act === 'compact' || t.act === t.task))) show(t.task ? 'think' : 'ponder')
      break
    case 'task_complete':
    case 'turn_complete':
      if (!t.spent) show('done', 4400)
      break
    case 'turn_aborted':
      show('pause', 15_000)
      break
    case 'stream_error':
      show('stuck', 15_000)
      break
    case 'error': {
      const err = p.codex_error_info
      if (/usage_limit|rate_limit|usageLimit|rateLimit/.test(str(err) || Object.keys(fields(err))[0] || '')) {
        t.spent = { how: 'slump', from: time, isAtDesk: !!t.task }
        show('spent', STALE)
      } else {
        show('lost', 15_000)
      }
      break
    }
    case 'exec_command_begin': work('command'); break
    case 'exec_command_end': work('command', true); break
    case 'patch_apply_begin': work('code'); break
    case 'patch_apply_end': work('code', true); break
    case 'web_search_begin': work('web'); break
    case 'web_search_end': work('web', true); break
    case 'mcp_tool_call_begin':
    case 'mcp_tool_call_end': {
      const inv = fields(p.invocation)
      work(classifyToolName(str(inv.tool ?? p.tool), inv.server ?? p.server), kind === 'mcp_tool_call_end')
      break
    }
    case 'collab_waiting_begin': work('team'); break
    case 'item_started':
    case 'item_completed': {
      const item = fields(p.item)
      const done = kind === 'item_completed'
      switch (item.type) {
        case 'UserMessage': show('ponder'); break
        case 'Reasoning':
          if (t.active && !(t.until > time && (t.act === 'compact' || t.act === t.task))) show(t.task ? 'think' : 'ponder')
          break
        case 'CommandExecution': {
          const parts = Array.isArray(item.parsed_cmd) ? item.parsed_cmd : []
          const isRead = parts.length > 0 && parts.every(c => ['read', 'search', 'list_files'].includes(str(fields(c).type)))
          work(isRead ? 'read' : 'command', done)
          break
        }
        case 'FileChange': work('code', done); break
        case 'WebSearch': work('web', done); break
        case 'CollabAgentToolCall': if (t.active) work('team', done); break
      }
      break
    }
  }
}

// --- Claude Code CLI record consumer ---

const WORK_RANK: Record<OwnWork | 'team', number> = { team: 1, reply: 1, read: 2, web: 3, command: 4, code: 5 }

function consumeClaudeRecord(t: SessionTrack, record: Fields, now: number): number | undefined {
  if (record.isSidechain === true) return
  const type = str(record.type)
  if (!type) return
  const time = Date.parse(str(record.timestamp) || str(fields(record.snapshot).timestamp))
  if (!Number.isFinite(time) || time < t.createdAt || now - time > STALE) return
  if (time > now) return time
  t.latest = Math.max(t.latest, time)
  const { show, work } = makeHelpers(t, time)

  if (type === 'system') {
    const sub = str(record.subtype)
    if (sub === 'compact_boundary' || sub === 'microcompact_boundary') show('compact', 3000)
    else if (sub === 'turn_duration' && !t.spent) show('done', 4400)
    else if (sub === 'api_error') show('stuck', 15_000)
    return
  }
  if (type === 'user') {
    const content = fields(record.message).content
    if (Array.isArray(content) && content.some(b => fields(b).type === 'tool_result')) {
      if (t.active && t.act !== 'compact') t.until = time + 1800
    } else if (!t.active) {
      show('ponder')
    }
    return
  }
  if (type === 'assistant') {
    const err = str(record.error)
    if (err || record.isApiErrorMessage === true) {
      if (/rate_limit|usage_limit|quota|429/i.test(err)) {
        t.spent = { how: 'slump', from: time, isAtDesk: !!t.task }
        show('spent', STALE)
      } else {
        show('lost', 15_000)
      }
      return
    }
    const content = fields(record.message).content
    if (!Array.isArray(content)) return
    let best: OwnWork | 'team' | undefined
    let hasText = false, hasThinking = false
    for (const raw of content) {
      const b = fields(raw)
      if (b.type === 'tool_use') {
        const mapped = classifyToolName(str(b.name))
        if (!best || WORK_RANK[mapped] > WORK_RANK[best]) best = mapped
      } else if (b.type === 'text') {
        hasText = true
      } else if (b.type === 'thinking') {
        hasThinking = true
      }
    }
    if (best) work(best)
    else if (hasText) work('reply')
    else if (hasThinking && !(t.until > time && (t.act === 'compact' || t.act === t.task))) show(t.task ? 'think' : 'ponder')
  }
}

// --- Grok Build (ACP updates.jsonl) record consumer ---

function classifyAcpToolKind(kind: string, titleOrName: string): OwnWork | 'team' {
  const k = kind.toLowerCase()
  if (k === 'read' || k === 'search') return 'read'
  if (k === 'edit' || k === 'delete' || k === 'move') return 'code'
  if (k === 'fetch') return 'web'
  if (k === 'execute') return 'command'
  if (titleOrName) return classifyToolName(titleOrName)
  return 'command'
}

function consumeGrokRecord(t: SessionTrack, record: Fields, now: number): number | undefined {
  const u = str(fields(record.update).sessionUpdate) ? fields(record.update) : record
  const kind = str(u.sessionUpdate || u.type)
  if (!kind) return
  const rawTs = str(record.timestamp || u.timestamp)
  const time = rawTs ? Date.parse(rawTs) : Math.min(t.mtime, now)
  if (!Number.isFinite(time) || time < t.createdAt || now - time > STALE) return
  if (time > now) return time
  t.latest = Math.max(t.latest, time)
  const { show, work } = makeHelpers(t, time)

  switch (kind) {
    case 'user_message_chunk':
    case 'turn_started':
      show('ponder')
      break
    case 'agent_thought_chunk':
    case 'thought':
      if (!(t.until > time && (t.act === 'compact' || t.act === t.task))) show(t.task ? 'think' : 'ponder')
      break
    case 'agent_message_chunk':
    case 'assistant_message':
      work('reply')
      break
    case 'tool_call':
    case 'tool_call_update': {
      const status = str(u.status).toLowerCase()
      const finished = status === 'completed' || status === 'failed' || status === 'done'
      work(classifyAcpToolKind(str(u.kind), str(u.name || u.toolName || u.title)), finished)
      break
    }
    case 'turn_completed':
    case 'turn_complete':
      if (!t.spent) show('done', 4400)
      break
    case 'compaction':
    case 'context_compacted':
      show('compact', 3000)
      break
    case 'error': {
      const err = str(u.code || u.error || u.message)
      if (/rate.?limit|usage.?limit|quota|429/i.test(err)) {
        t.spent = { how: 'slump', from: time, isAtDesk: !!t.task }
        show('spent', STALE)
      } else {
        show('lost', 15_000)
      }
      break
    }
  }
}

// --- DeepSeek Harness (dsh) record consumer ---

function consumeDshRecord(t: SessionTrack, record: Fields, now: number): number | undefined {
  const type = str(record.type)
  if (!type) return
  const rawTs = str(record.timestamp || record.createdAt || fields(record.payload).timestamp)
  const time = rawTs ? Date.parse(rawTs) : Math.min(t.mtime, now)
  if (!Number.isFinite(time) || time < t.createdAt || now - time > STALE) return
  if (time > now) return time
  t.latest = Math.max(t.latest, time)
  const { show, work } = makeHelpers(t, time)

  if (fields(record.surfaceOp).op === 'replace' || type === 'compaction' || type === 'session/compacted') {
    show('compact', 3000)
    return
  }
  switch (type) {
    case 'session/start':
    case 'turn/start':
    case 'step/start':
    case 'user/message':
      show('ponder')
      break
    case 'assistant/reasoning':
      if (!(t.until > time && (t.act === 'compact' || t.act === t.task))) show(t.task ? 'think' : 'ponder')
      break
    case 'assistant/chunk':
      work('reply')
      break
    case 'assistant/message': {
      const content = fields(record.message).content
      if (!Array.isArray(content)) { work('reply'); break }
      let best: OwnWork | 'team' | undefined
      let hasText = false, hasThinking = false
      for (const raw of content) {
        const b = fields(raw)
        if (b.type === 'tool_call' || b.type === 'tool_use') {
          const mapped = classifyToolName(str(b.name))
          if (!best || WORK_RANK[mapped] > WORK_RANK[best]) best = mapped
        } else if (b.type === 'text') hasText = true
        else if (b.type === 'thinking' || b.type === 'reasoning') hasThinking = true
      }
      if (best) work(best)
      else if (hasText) work('reply')
      else if (hasThinking) show(t.task ? 'think' : 'ponder')
      break
    }
    case 'tool/call':
      work(classifyToolName(str(record.name || fields(record.payload).name)))
      break
    case 'tool/result':
      if (t.active && t.act !== 'compact') t.until = time + 1800
      break
    case 'turn/end':
    case 'session/end':
      if (!t.spent) show('done', 4400)
      break
    case 'error':
    case 'step/error': {
      const err = str(record.code || record.error || fields(record.payload).code)
      if (/rate.?limit|usage.?limit|quota|429/i.test(err)) {
        t.spent = { how: 'slump', from: time, isAtDesk: !!t.task }
        show('spent', STALE)
      } else {
        show('lost', 15_000)
      }
      break
    }
  }
}

// --- Optimized generic checked JSONL session watcher ---

type Meta = { path: string; createdAt: number; id: string }
type Snapshot = {
  version: string
  dev: number
  ino: number
  offset: number
  firstLineEnd: number
  headCheck: Buffer
  tailCheck: Buffer
  track: SessionTrack
  nextAt: number
}
type Binding = { startedAt: number; meta: Meta; snapshot?: Snapshot }
type MetaCacheEntry = { ver: string; meta: Meta | null; futureAt: number }

type HeaderParseResult =
  | { kind: 'ok'; meta: Meta }
  | { kind: 'future'; at: number }
  | { kind: 'reject' }

type SessionFormat = {
  home: string
  listCandidates: (home: string, now: number, minStartedAt: number) => string[]
  parseHeader: (record: Fields, path: string, stat: Stats, now: number) => HeaderParseResult
  consume: (t: SessionTrack, record: Fields, now: number) => number | undefined
}

function bytes(fd: number, start: number, count: number) {
  const buf = Buffer.allocUnsafe(count)
  for (let n = 0; n < count;) {
    const read = readSync(fd, buf, n, count - n, start + n)
    if (!read) throw new Error('File changed during read')
    n += read
  }
  return buf
}

function version(s: Stats) {
  return [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join('/')
}

function lstatDir(path: string): Stats | undefined {
  try {
    const st = lstatSync(path, { throwIfNoEntry: false })
    return st?.isDirectory() ? st : undefined
  } catch { return }
}

type ReadSessionOutcome<T> = { ioError: false; value: T | undefined; futureAt?: number } | { ioError: true }

// Validate the header and consume the bounded tail on the same checked handle.
// A failed, partial or changed read never commits a new snapshot.
function readSession<T>(
  fmt: SessionFormat,
  path: string,
  now: number,
  consume: (m: Meta, fd: number, s: Stats, headEnd: number, headCheck: Buffer) => T,
): ReadSessionOutcome<T> {
  let fd: number | undefined
  try {
    if (!plainDirectory(fmt.home)) return { ioError: true }
    fd = openChecked(fmt.home, path)
    if (!plainDirectory(fmt.home)) return { ioError: true }
    const stat = fstatSync(fd)
    let first = bytes(fd, 0, Math.min(stat.size, FIRST_LINE_MAX))
    if (!first.includes(10) && first.length < stat.size) first = bytes(fd, 0, Math.min(stat.size, TAIL))
    const end = first.indexOf(10)
    if (end < 0) return { ioError: true }
    const parsed = fmt.parseHeader(parse(first.toString('utf8', 0, end)), path, stat, now)
    if (parsed.kind === 'future') return { ioError: false, value: undefined, futureAt: parsed.at }
    if (parsed.kind === 'reject') return { ioError: false, value: undefined }
    const headCheck = Buffer.from(first.subarray(0, Math.min(HEAD_CHECK_MAX, end + 1)))
    const out = consume(parsed.meta, fd, stat, end, headCheck)
    if (plainDirectory(fmt.home) && version(fstatSync(fd)) === version(stat)) {
      return { ioError: false, value: out }
    }
    return { ioError: true }
  } catch {
    return { ioError: true }
  } finally {
    if (fd !== undefined) try { closeSync(fd) } catch { /* closed concurrently */ }
  }
}

function fullSnapshot(
  fmt: SessionFormat,
  m: Meta,
  fd: number,
  s: Stats,
  firstLineEnd: number,
  headCheck: Buffer,
  now: number,
): Snapshot {
  const t: SessionTrack = {
    path: m.path, offset: 0, size: s.size, inode: s.ino, mtime: s.mtimeMs,
    createdAt: m.createdAt, latest: m.createdAt, act: 'ponder', task: null,
    computer: 0, until: 0, active: true,
  }
  const start = Math.max(0, s.size - TAIL)
  const from = start ? start - 1 : 0
  const buf = bytes(fd, from, s.size - from)
  let pos = start ? buf.indexOf(10) + 1 : 0
  let nextAt = Infinity
  if (!start || pos) {
    for (let end; (end = buf.indexOf(10, pos)) !== -1; pos = end + 1) {
      const deferred = fmt.consume(t, parse(buf.toString('utf8', pos, end)), now)
      if (deferred !== undefined) nextAt = Math.min(nextAt, deferred)
    }
  }
  const offset = from + pos
  t.offset = offset
  const tailStart = Math.max(0, pos - TAIL_CHECK_MAX)
  const tailCheck = Buffer.from(buf.subarray(tailStart, pos))
  return { version: version(s), dev: s.dev, ino: s.ino, offset, firstLineEnd, headCheck, tailCheck, track: t, nextAt }
}

function tryIncrementalObserve(fmt: SessionFormat, b: Binding, prev: Snapshot, now: number): Snapshot | 'fallback' | undefined {
  let fd: number | undefined
  try {
    if (!plainDirectory(fmt.home)) return undefined
    fd = openChecked(fmt.home, b.meta.path)
    if (!plainDirectory(fmt.home)) return undefined
    const s = fstatSync(fd)
    if (s.dev !== prev.dev || s.ino !== prev.ino || s.size < prev.offset || s.size - prev.offset > TAIL) {
      return 'fallback'
    }
    const headProbe = bytes(fd, 0, prev.headCheck.length)
    if (!headProbe.equals(prev.headCheck)) return 'fallback'
    if (prev.firstLineEnd >= prev.headCheck.length) {
      if (prev.firstLineEnd >= s.size || bytes(fd, prev.firstLineEnd, 1)[0] !== 10) return 'fallback'
    }
    const deltaStart = prev.offset - prev.tailCheck.length
    const deltaBuf = bytes(fd, deltaStart, s.size - deltaStart)
    if (!deltaBuf.subarray(0, prev.tailCheck.length).equals(prev.tailCheck)) return 'fallback'

    const t: SessionTrack = {
      ...prev.track,
      size: s.size,
      mtime: s.mtimeMs,
      ...(prev.track.spent && { spent: { ...prev.track.spent } }),
    }
    let pos = prev.tailCheck.length
    let nextAt = prev.nextAt
    for (let end; (end = deltaBuf.indexOf(10, pos)) !== -1; pos = end + 1) {
      const deferred = fmt.consume(t, parse(deltaBuf.toString('utf8', pos, end)), now)
      if (deferred !== undefined) nextAt = Math.min(nextAt, deferred)
    }
    const offset = deltaStart + pos
    t.offset = offset
    const tailStart = Math.max(0, pos - TAIL_CHECK_MAX)
    const tailCheck = Buffer.from(deltaBuf.subarray(tailStart, pos))
    if (plainDirectory(fmt.home) && version(fstatSync(fd)) === version(s)) {
      return {
        version: version(s), dev: s.dev, ino: s.ino, offset,
        firstLineEnd: prev.firstLineEnd, headCheck: prev.headCheck, tailCheck, track: t, nextAt,
      }
    }
    return undefined
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) try { closeSync(fd) } catch { /* closed concurrently */ }
  }
}

function observe(fmt: SessionFormat, b: Binding, now: number): Snapshot | undefined {
  // Fast path #1: unchanged file metadata -> skip openSync, header read, and JSON.parse.
  if (!plainDirectory(fmt.home)) return undefined
  const st = plainFile(fmt.home, b.meta.path)
  if (!st) return undefined
  const ver = version(st)
  const prev = b.snapshot
  if (prev && prev.version === ver && prev.track.latest <= now && now < prev.nextAt) return prev

  // Fast path #2: verified append-only growth -> read only head/tail fingerprints + appended delta.
  if (prev && st.dev === prev.dev && st.ino === prev.ino && st.size >= prev.offset &&
      st.size - prev.offset <= TAIL && prev.track.latest <= now && now < prev.nextAt &&
      now - prev.track.latest <= STALE) {
    const inc = tryIncrementalObserve(fmt, b, prev, now)
    if (inc !== 'fallback') return inc
  }

  // Full path: re-validate header and re-parse bounded 512 KiB tail.
  const out = readSession(fmt, b.meta.path, now, (m, fd, s, firstLineEnd, headCheck): Snapshot | undefined => {
    if (m.createdAt !== b.meta.createdAt || m.id !== b.meta.id) return undefined
    if (prev && prev.version === version(s) && prev.track.latest <= now && now < prev.nextAt) return prev
    return fullSnapshot(fmt, m, fd, s, firstLineEnd, headCheck, now)
  })
  return out.ioError ? undefined : out.value
}

type SingleAgentRequest = { key: string; startedAt: number }

function createJsonlSessionWatcher(fmt: SessionFormat) {
  const bindings = new Map<string, Binding>()
  const retired = new Map<string, number>()
  const metaCache = new Map<string, MetaCacheEntry>()
  let unresolved = new Map<string, number>()
  let uncertain: { start: number; end: number }[] = []
  let lastScan = -Infinity

  const cacheMeta = (path: string, entry: MetaCacheEntry) => {
    if (metaCache.size >= META_CACHE_MAX && !metaCache.has(path)) {
      metaCache.delete(metaCache.keys().next().value!)
    }
    metaCache.set(path, entry)
  }

  return {
    poll(requests: readonly SingleAgentRequest[], now: number,
      ended: readonly (SingleAgentRequest & { endedAt: number })[] = []): Map<string, ExternalGuestResult> {
      const results = new Map<string, ExternalGuestResult>()
      const active = new Map(requests.map(r => [r.key, r.startedAt]))
      const closed = new Map(ended.map(item => [item.key, item]))
      for (const [k, b] of bindings) {
        if (active.get(k) === b.startedAt) continue
        retired.set(b.meta.path, b.meta.createdAt)
        bindings.delete(k)
        closed.delete(k)
      }
      const earliest = requests.reduce((v, r) => Math.min(v, r.startedAt), Infinity)
      for (const [key, startedAt] of unresolved) {
        if (active.get(key) !== startedAt && !closed.has(key)) closed.set(key, { key, startedAt, endedAt: now })
      }
      for (const { startedAt, endedAt } of closed.values()) {
        if (endedAt >= earliest) uncertain.push({ start: startedAt, end: endedAt })
      }
      const merged: typeof uncertain = []
      for (const span of uncertain.sort((a, b) => a.start - b.start)) {
        if (span.end < earliest) continue
        const prev = merged.at(-1)
        if (prev && span.start <= prev.end) prev.end = Math.max(prev.end, span.end)
        else merged.push(span)
      }
      uncertain = merged
      for (const [path, time] of retired) {
        if (time < earliest) retired.delete(path)
      }
      const pending = requests.filter(r => !bindings.has(r.key)).sort((a, b) => a.startedAt - b.startedAt)
      if (!pending.length) lastScan = -Infinity
      if (pending.length && now - lastScan >= SCAN_MS) {
        lastScan = now
        const used = new Set([...bindings.values()].map(b => b.meta.path))
        const found: Meta[] = []
        const verifiedDirs = new Set<string>()
        const dirOk = (dir: string) => {
          if (verifiedDirs.has(dir)) return true
          let cur = fmt.home
          const parts = dir.slice(fmt.home.length).split(/[\\/]/).filter(Boolean)
          for (const part of parts) {
            cur = join(cur, part)
            if (!plainDirectory(cur)) return false
          }
          verifiedDirs.add(dir)
          return true
        }
        try {
          scan: for (const path of fmt.listCandidates(fmt.home, now, pending[0].startedAt)) {
            if (used.has(path)) continue
            const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
            const parent = slash > fmt.home.length ? path.slice(0, slash) : fmt.home
            const st = dirOk(parent) ? lstatSync(path, { throwIfNoEntry: false }) : undefined
            if (!st?.isFile() || st.mtimeMs < pending[0].startedAt) continue
            const ver = version(st)
            const cached = metaCache.get(path)
            let meta: Meta | undefined
            if (cached && cached.ver === ver && now < cached.futureAt) {
              meta = cached.meta ?? undefined
            } else {
              const res = readSession(fmt, path, now, m => m)
              if (!res.ioError) {
                meta = res.value
                cacheMeta(path, { ver, meta: meta ?? null, futureAt: res.futureAt ?? Infinity })
              }
            }
            if (meta && meta.createdAt >= pending[0].startedAt && retired.get(path) !== meta.createdAt &&
                !uncertain.some(span => span.start <= meta.createdAt && meta.createdAt <= span.end)) found.push(meta)
            if (found.length > pending.length) break scan
          }
          // Under one new log per invocation, accept only a unique causal bijection.
          found.sort((a, b) => a.createdAt - b.createdAt)
          if (found.length === pending.length && found.every((m, i) =>
            pending[i].startedAt <= m.createdAt && (!pending[i + 1] || m.createdAt < pending[i + 1].startedAt))) {
            pending.forEach((r, i) => bindings.set(r.key, { startedAt: r.startedAt, meta: found[i] }))
          }
        } catch { /* No assignment from a failed enumeration. */ }
      }
      unresolved = new Map([...active].filter(([key]) => !bindings.has(key)))
      for (const r of requests) {
        const b = bindings.get(r.key)
        const snap = b && observe(fmt, b, now)
        if (b && snap) b.snapshot = snap
        const t = snap?.track
        if (!t || now - t.latest > STALE) {
          results.set(r.key, {
            latest: r.startedAt,
            activity: { act: 'ponder', task: null, computer: 0, helpers: [], born: 0 },
          })
          continue
        }
        const act = t.until && now >= t.until ? (t.active ? 'think' : 'idle') : t.act
        results.set(r.key, {
          latest: t.latest,
          activity: {
            act, task: act === 'idle' || act === 'sleep' ? null : t.task,
            computer: t.computer, helpers: [], born: 0, spent: act === 'spent' ? t.spent : undefined,
          },
        })
      }
      return results
    },
  }
}

// --- Format definitions for Tier-1 agents ---

function codexDateCandidates(home: string, now: number): string[] {
  const out: string[] = []
  const today = new Date(now)
  const yesterday = new Date(now)
  yesterday.setDate(today.getDate() - 1)
  for (const d of [today, yesterday]) {
    let dir = home
    if (!plainDirectory(dir)) continue
    const parts = ['sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0')]
    if (!parts.every(name => plainDirectory(dir = join(dir, name)))) continue
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.isFile() && ent.name.endsWith('.jsonl')) out.push(join(dir, ent.name))
    }
  }
  return out
}

function claudeProjectCandidates(home: string, _now: number, minStartedAt: number): string[] {
  if (!plainDirectory(home)) return []
  const projects = join(home, 'projects')
  if (!plainDirectory(projects)) return []
  const out: string[] = []
  const cutoff = minStartedAt - 2000
  for (const proj of readdirSync(projects, { withFileTypes: true })) {
    if (!proj.isDirectory()) continue
    const projDir = join(projects, proj.name)
    const dst = lstatDir(projDir)
    if (!dst || dst.mtimeMs < cutoff) continue
    for (const ent of readdirSync(projDir, { withFileTypes: true })) {
      if (ent.isFile() && ent.name.endsWith('.jsonl')) out.push(join(projDir, ent.name))
    }
  }
  return out
}

function grokSessionCandidates(home: string, _now: number, minStartedAt: number): string[] {
  if (!plainDirectory(home)) return []
  const sessions = join(home, 'sessions')
  if (!plainDirectory(sessions)) return []
  const out: string[] = []
  const cutoff = minStartedAt - 2000
  for (const proj of readdirSync(sessions, { withFileTypes: true })) {
    if (!proj.isDirectory()) continue
    const projDir = join(sessions, proj.name)
    const pst = lstatDir(projDir)
    if (!pst || pst.mtimeMs < cutoff) continue
    for (const sess of readdirSync(projDir, { withFileTypes: true })) {
      if (!sess.isDirectory()) continue
      const sessDir = join(projDir, sess.name)
      const sst = lstatDir(sessDir)
      if (!sst || sst.mtimeMs < cutoff) continue
      out.push(join(sessDir, 'updates.jsonl'))
    }
  }
  return out
}

function dshSessionCandidates(home: string, _now: number, minStartedAt: number): string[] {
  if (!plainDirectory(home)) return []
  const sessions = join(home, 'sessions')
  if (!plainDirectory(sessions)) return []
  const out: string[] = []
  const cutoff = minStartedAt - 2000
  for (const ent of readdirSync(sessions, { withFileTypes: true })) {
    if (ent.isFile() && ent.name.endsWith('.jsonl')) {
      out.push(join(sessions, ent.name))
    } else if (ent.isDirectory()) {
      const subDir = join(sessions, ent.name)
      const sst = lstatDir(subDir)
      if (!sst || sst.mtimeMs < cutoff) continue
      for (const child of readdirSync(subDir, { withFileTypes: true })) {
        if (child.isFile() && child.name.endsWith('.jsonl')) out.push(join(subDir, child.name))
      }
    }
  }
  return out
}

function codexFormat(codexHome?: string): SessionFormat {
  return {
    home: resolve(codexHome || process.env.CODEX_HOME || join(homedir(), '.codex')),
    listCandidates: codexDateCandidates,
    parseHeader(r, path, _stat, now) {
      const p = fields(r.payload)
      if (r.type !== 'session_meta' || (p.source !== 'cli' && p.source !== 'exec')) return { kind: 'reject' }
      if (p.originator !== undefined && p.originator !== 'codex_exec' && p.originator !== 'codex_cli_rs') return { kind: 'reject' }
      const createdAt = Date.parse(str(p.timestamp) || str(r.timestamp))
      if (!Number.isFinite(createdAt)) return { kind: 'reject' }
      if (createdAt > now) return { kind: 'future', at: createdAt }
      return { kind: 'ok', meta: { path, createdAt, id: str(p.id) } }
    },
    consume: consumeCodexRecord,
  }
}

const CLAUDE_ROOT_TYPES = new Set(['user', 'assistant', 'system', 'progress', 'queue-operation', 'file-history-snapshot'])

function claudeFormat(claudeHome?: string): SessionFormat {
  return {
    home: resolve(claudeHome || process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')),
    listCandidates: claudeProjectCandidates,
    parseHeader(r, path, _stat, now) {
      if (r.isSidechain === true) return { kind: 'reject' }
      if (!CLAUDE_ROOT_TYPES.has(str(r.type))) return { kind: 'reject' }
      const createdAt = Date.parse(str(r.timestamp) || str(fields(r.snapshot).timestamp))
      if (!Number.isFinite(createdAt)) return { kind: 'reject' }
      if (createdAt > now) return { kind: 'future', at: createdAt }
      return { kind: 'ok', meta: { path, createdAt, id: str(r.sessionId) || basename(path, '.jsonl') } }
    },
    consume: consumeClaudeRecord,
  }
}

function grokFormat(grokHome?: string): SessionFormat {
  return {
    home: resolve(grokHome || process.env.GROK_HOME || join(homedir(), '.grok')),
    listCandidates: grokSessionCandidates,
    parseHeader(r, path, stat, now) {
      const u = str(fields(r.update).sessionUpdate) ? fields(r.update) : r
      if (!str(u.sessionUpdate || u.type)) return { kind: 'reject' }
      const rawTs = str(r.timestamp || u.timestamp)
      const createdAt = rawTs ? Date.parse(rawTs) : (stat.birthtimeMs > 0 ? Math.min(stat.birthtimeMs, stat.mtimeMs) : stat.mtimeMs)
      if (!Number.isFinite(createdAt)) return { kind: 'reject' }
      if (createdAt > now) return { kind: 'future', at: createdAt }
      return { kind: 'ok', meta: { path, createdAt, id: str(r.sessionId || u.sessionId) || basename(join(path, '..')) } }
    },
    consume: consumeGrokRecord,
  }
}

const DSH_EVENT_RE = /^(?:session|turn|step|user|assistant|tool)\/|^(?:compaction|error)$/

function dshFormat(dshHome?: string): SessionFormat {
  return {
    home: resolve(dshHome || process.env.DSH_HOME || join(homedir(), '.dsh')),
    listCandidates: dshSessionCandidates,
    parseHeader(r, path, stat, now) {
      if (!DSH_EVENT_RE.test(str(r.type))) return { kind: 'reject' }
      const rawTs = str(r.timestamp || r.createdAt || fields(r.payload).timestamp)
      const createdAt = rawTs ? Date.parse(rawTs) : (stat.birthtimeMs > 0 ? Math.min(stat.birthtimeMs, stat.mtimeMs) : stat.mtimeMs)
      if (!Number.isFinite(createdAt)) return { kind: 'reject' }
      if (createdAt > now) return { kind: 'future', at: createdAt }
      return { kind: 'ok', meta: { path, createdAt, id: str(r.sessionId || r.id) || basename(path, '.jsonl') } }
    },
    consume: consumeDshRecord,
  }
}

export function createCodexGuestWatcher(codexHome?: string) {
  return createJsonlSessionWatcher(codexFormat(codexHome))
}

export function createExternalGuestWatcher(homes: ExternalGuestHomes = {}) {
  const watchers: Partial<Record<ExternalAgentId, ReturnType<typeof createJsonlSessionWatcher>>> = {
    codex: createJsonlSessionWatcher(codexFormat(homes.codexHome)),
    claude: createJsonlSessionWatcher(claudeFormat(homes.claudeHome)),
    grok: createJsonlSessionWatcher(grokFormat(homes.grokHome)),
    dsh: createJsonlSessionWatcher(dshFormat(homes.dshHome)),
  }
  const activeAgents = new Set<ExternalAgentId>()
  return {
    poll(
      requests: readonly ExternalGuestRequest[],
      now: number,
      ended: readonly (ExternalGuestRequest & { endedAt: number })[] = [],
    ): Map<string, ExternalGuestResult> {
      const results = new Map<string, ExternalGuestResult>()
      if (!requests.length && !ended.length && !activeAgents.size) return results

      const byAgent = new Map<ExternalAgentId, ExternalGuestRequest[]>()
      const endedByAgent = new Map<ExternalAgentId, (ExternalGuestRequest & { endedAt: number })[]>()
      for (const r of requests) {
        const list = byAgent.get(r.agent) ?? []
        list.push(r)
        byAgent.set(r.agent, list)
      }
      for (const e of ended) {
        const list = endedByAgent.get(e.agent) ?? []
        list.push(e)
        endedByAgent.set(e.agent, list)
      }

      const toPoll = new Set<ExternalAgentId>([...activeAgents, ...byAgent.keys(), ...endedByAgent.keys()])
      activeAgents.clear()
      for (const agent of toPoll) {
        const reqs = byAgent.get(agent) ?? []
        const ends = endedByAgent.get(agent) ?? []
        if (reqs.length) activeAgents.add(agent)
        const w = watchers[agent]
        if (w) {
          for (const [k, v] of w.poll(reqs, now, ends)) results.set(k, v)
        } else {
          // Tier-3 zero-I/O external agents: show active guest desk in ponder without disk scanning.
          for (const r of reqs) {
            results.set(r.key, {
              latest: r.startedAt,
              activity: { act: 'ponder', task: null, computer: 0, helpers: [], born: 0 },
            })
          }
        }
      }
      return results
    },
  }
}
