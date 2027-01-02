import { closeSync, fstatSync, readSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { openChecked, plainDirectory, plainFile } from './checked-reader.ts'
import type { Act, Activity, OwnWork, Spent } from './types'

const TAIL = 512 * 1024
const FIRST_LINE_MAX = 32 * 1024
const STALE = 10 * 60_000
const SCAN_MS = 1000

const CODEX_BIN_RE = /^codex(?:\.exe|\.cmd|\.bat|\.ps1)?$/i
const NON_WORK_SUBCOMMANDS = new Set([
  'plugin', 'login', 'logout', 'mcp', 'mcp-server', 'features', 'completion',
  'cloud', 'debug', 'app', 'app-server', 'sandbox', 'help', 'execpolicy',
  'agents', 'archive', 'unarchive', 'delete', 'doctor', 'queue', 'remote-control',
  'update', 'apply', 'migrate-rollouts', 'migrate-nfs-db', 'exec-server',
])
const FLAGS_WITH_VALUE = new Set([
  '-m', '--model', '-c', '--config', '-C', '--cd', '-p', '--profile',
  '-s', '--sandbox', '-a', '--ask-for-approval', '-o', '--output-last-message',
  '--output-schema', '-i', '--image', '--add-dir', '--color', '--local-provider',
  '--enable', '--disable', '--remote', '--remote-auth-token-env', '--cyber-access-program',
  '--env', '--thread-source',
])
const SWITCHES = new Set([
  '--search', '--oss', '--full-auto', '--no-alt-screen', '--no-daemon',
  '--worktree', '--cloud',
  '--dangerously-bypass-approvals-and-sandbox', '--yolo', '--strict-config',
  '--dangerously-bypass-hook-trust', '--approve-for-me', '--not-so-yolo',
])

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
    } else if (word === undefined && c === '@' && (n === '"' || n === "'") && s[i+2] === '\n') {
      const end = s.indexOf('\n' + n + '@', i+2)
      if (end < 0) return
      word = '\0'
      i = end + 2
    } else if (word === undefined && c === '<' && n === '#') {
      const end = s.indexOf('#>', i+2)
      if (end < 0) return
      i = end + 1
    } else if (word === undefined && c === '#') {
      while (i+1 < s.length && s[i+1] !== '\n') i++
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

function workArgv(a: string[]): boolean {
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
      else if (!/^(?:-i|--ignore-environment|-|--(?:unset|chdir)=.+|-[uC].+)$/.test(flag)) return false
    }
    assignments()
  }
  const exe = (a[i++] ?? '').replace(/\\/g, '/')
  if (/^[\w+.-]+:\/\//.test(exe) || exe.endsWith('/') || !CODEX_BIN_RE.test(basename(exe))) return false
  let action = '', execSubcommand = false
  for (; i < a.length; i++) {
    const t = a[i]
    if (t === '--') return !!action || !!a[i+1]
    if (/^-[hV]/.test(t) || t === '--help' || t === '--version') return false
    if (FLAGS_WITH_VALUE.has(t)) {
      if (++i >= a.length || /^--?[^-]/.test(a[i])) return false
    } else if (t.includes('=') && FLAGS_WITH_VALUE.has(t.split('=', 1)[0])) {
      continue
    } else if (t.startsWith('-') && t !== '-') {
      if (!action && !SWITCHES.has(t) && !/^-[mcCpsaoi].+/.test(t)) return false
    } else if (!action) {
      if (!t || NON_WORK_SUBCOMMANDS.has(t.toLowerCase())) return false
      action = t
      execSubcommand = t === 'exec' || t === 'e'
    } else if (execSubcommand) {
      if (t === 'help') return false
      execSubcommand = false
    }
  }
  return !!action
}

export function isCodexWorkCommand(commandLine: string): boolean {
  return commandList(commandLine)?.commands.some(workArgv) ?? false
}

export function codexExitIsDirect(commandLine: string): boolean {
  const parsed = commandList(commandLine)
  if (!parsed || parsed.ambiguous) return false
  const a = parsed.commands
  return !!a.length && workArgv(a[a.length-1]) && !a.slice(0, -1).some(workArgv)
}

function classifyCodexTool(name: string, namespace?: unknown): OwnWork | 'team' {
  if (/cua_repl/.test(str(namespace)) || /web[_.]+(search|run|fetch)|browser|image_query|literature_search|cua_repl/.test(name)) return 'web'
  if (name === 'send_message_to_user_async') return 'reply'
  if (/agent|send_message|send_input/.test(name)) return 'team'
  if (/apply_patch|edit_file|write_file|create_file|FileChange/.test(name)) return 'code'
  if (/read|search|list_|get_|find_|view_|grep|glob|ImageView/.test(name)) return 'read'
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

function consumeCodexRecord(t: SessionTrack, record: Fields, now: number) {
  if (record.type !== 'response_item' && record.type !== 'event_msg' && record.type !== 'compacted') return
  const p = fields(record.payload)
  const kind = str(p.type)
  if (record.type !== 'compacted' && !kind) return
  const time = Date.parse(str(record.timestamp))
  if (!Number.isFinite(time) || time < t.createdAt || now - time > STALE) return
  if (time > now) return time
  t.latest = Math.max(t.latest, time)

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
        work(classifyCodexTool(nested ?? name, p.namespace))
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
    case 'exec_command_begin':
      work('command')
      break
    case 'exec_command_end':
      work('command', true)
      break
    case 'patch_apply_begin':
      work('code')
      break
    case 'patch_apply_end':
      work('code', true)
      break
    case 'web_search_begin':
      work('web')
      break
    case 'web_search_end':
      work('web', true)
      break
    case 'mcp_tool_call_begin':
    case 'mcp_tool_call_end': {
      const inv = fields(p.invocation)
      work(classifyCodexTool(str(inv.tool ?? p.tool), inv.server ?? p.server), kind === 'mcp_tool_call_end')
      break
    }
    case 'collab_waiting_begin':
      work('team')
      break
    case 'item_started':
    case 'item_completed': {
      const item = fields(p.item)
      const done = kind === 'item_completed'
      switch (item.type) {
        case 'UserMessage':
          show('ponder')
          break
        case 'Reasoning':
          if (t.active && !(t.until > time && (t.act === 'compact' || t.act === t.task))) show(t.task ? 'think' : 'ponder')
          break
        case 'CommandExecution': {
          const parts = Array.isArray(item.parsed_cmd) ? item.parsed_cmd : []
          const isRead = parts.length > 0 && parts.every(c => ['read', 'search', 'list_files'].includes(str(fields(c).type)))
          work(isRead ? 'read' : 'command', done)
          break
        }
        case 'FileChange':
          work('code', done)
          break
        case 'WebSearch':
          work('web', done)
          break
        case 'CollabAgentToolCall':
          if (t.active) work('team', done)
          break
      }
      break
    }
  }
}

function dateFolders(home: string, now: number) {
  const dirs: string[] = []
  const today = new Date(now)
  const yesterday = new Date(now)
  yesterday.setDate(today.getDate() - 1)
  for (const d of [today, yesterday]) {
    let path = home
    if (!plainDirectory(path)) continue
    const parts = ['sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0')]
    if (parts.every(name => plainDirectory(path = join(path, name)))) dirs.push(path)
  }
  return dirs
}

type Meta = { path: string; createdAt: number; id: string }
type Snapshot = { version: string; track: SessionTrack; nextAt: number }
type Binding = { startedAt: number; meta: Meta; snapshot?: Snapshot }
export type CodexGuestRequest = { key: string; startedAt: number }
export type CodexGuestResult = { activity: Activity; latest: number }

function bytes(fd: number, start: number, count: number) {
  const buf = Buffer.allocUnsafe(count)
  for (let n = 0; n < count;) {
    const read = readSync(fd, buf, n, count - n, start + n)
    if (!read) throw new Error('File changed during read')
    n += read
  }
  return buf
}

function version(s: import('node:fs').Stats) {
  return [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join('/')
}

// Validate the header and consume the bounded tail on the same checked handle.
// A failed, partial or changed read never commits a new snapshot.
function session<T>(home: string, path: string, now: number,
  consume: (m: Meta, fd: number, s: import('node:fs').Stats) => T): T | undefined {
  let fd: number | undefined
  try {
    if (!plainDirectory(home)) return
    fd = openChecked(home, path)
    if (!plainDirectory(home)) return
    const stat = fstatSync(fd)
    let first = bytes(fd, 0, Math.min(stat.size, FIRST_LINE_MAX))
    if (!first.includes(10) && first.length < stat.size) first = bytes(fd, 0, Math.min(stat.size, TAIL))
    const end = first.indexOf(10)
    if (end < 0) return
    const r = parse(first.toString('utf8', 0, end))
    const p = fields(r.payload)
    if (r.type !== 'session_meta' || (p.source !== 'cli' && p.source !== 'exec')) return
    if (p.originator !== undefined && p.originator !== 'codex_exec' && p.originator !== 'codex_cli_rs') return
    const createdAt = Date.parse(str(p.timestamp) || str(r.timestamp))
    if (!Number.isFinite(createdAt) || createdAt > now) return
    const out = consume({ path, createdAt, id: str(p.id) }, fd, stat)
    if (plainDirectory(home) && version(fstatSync(fd)) === version(stat)) return out
  } catch { /* Retry on the next poll, including sharing violations. */ }
  finally {
    if (fd !== undefined) try { closeSync(fd) } catch { /* closed concurrently */ }
  }
}

function observe(home: string, b: Binding, now: number) {
  return session(home, b.meta.path, now, (m, fd, s): Snapshot | undefined => {
    if (m.createdAt !== b.meta.createdAt || m.id !== b.meta.id) return
    if (b.snapshot?.version === version(s) && b.snapshot.track.latest <= now && now < b.snapshot.nextAt) return b.snapshot
    const t: SessionTrack = {
      path: m.path, offset: 0, size: s.size, inode: s.ino, mtime: s.mtimeMs,
      createdAt: m.createdAt, latest: m.createdAt, act: 'ponder', task: null,
      computer: 0, until: 0, active: true,
    }
    const start = Math.max(0, s.size - TAIL)
    const from = start ? start - 1 : 0
    const buf = bytes(fd, from, s.size - from)
    let pos = start ? buf.indexOf(10) + 1 : 0
    // A writer can append after the poll sampled its clock and before we read.
    let nextAt = Infinity
    if (!start || pos) {
      for (let end; (end = buf.indexOf(10, pos)) !== -1; pos = end + 1) {
        const deferred = consumeCodexRecord(t, parse(buf.toString('utf8', pos, end)), now)
        if (deferred !== undefined) nextAt = Math.min(nextAt, deferred)
      }
    }
    return { version: version(s), track: t, nextAt }
  })
}

export function createCodexGuestWatcher(codexHome?: string) {
  const home = resolve(codexHome || process.env.CODEX_HOME || join(homedir(), '.codex'))
  const bindings = new Map<string, Binding>()
  const retired = new Map<string, number>()
  let unresolved = new Map<string, number>()
  let uncertain: { start: number; end: number }[] = []
  let lastScan = -Infinity
  return {
    poll(requests: readonly CodexGuestRequest[], now: number,
      ended: readonly (CodexGuestRequest & { endedAt: number })[] = []): Map<string, CodexGuestResult> {
      const results = new Map<string, CodexGuestResult>()
      const active = new Map(requests.map(r => [r.key, r.startedAt]))
      const closed = new Map(ended.map(item => [item.key, item]))
      for (const [k, b] of bindings) {
        if (active.get(k) === b.startedAt) continue
        retired.set(b.meta.path, b.meta.createdAt)
        bindings.delete(k)
        closed.delete(k)
      }
      const earliest = requests.reduce((v, r) => Math.min(v, r.startedAt), Infinity)
      // An unbound launch can disappear while its log is still a candidate for
      // another request. Keep the union of its possible creation intervals.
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
        try {
          scan: for (const dir of dateFolders(home, now)) {
            for (const ent of readdirSync(dir, { withFileTypes: true })) {
              if (!ent.isFile() || !ent.name.endsWith('.jsonl')) continue
              const path = join(dir, ent.name)
              if (used.has(path)) continue
              const st = plainFile(home, path)
              if (!st || st.mtimeMs < pending[0].startedAt) continue
              const meta = session(home, path, now, m => m)
              if (meta && meta.createdAt >= pending[0].startedAt && retired.get(path) !== meta.createdAt &&
                  !uncertain.some(span => span.start <= meta.createdAt && meta.createdAt <= span.end)) found.push(meta)
              if (found.length > pending.length) break scan
            }
          }
          // Under one new log per invocation, accept only a unique causal bijection.
          found.sort((a, b) => a.createdAt - b.createdAt)
          if (found.length === pending.length && found.every((m, i) =>
            pending[i].startedAt <= m.createdAt && (!pending[i+1] || m.createdAt < pending[i+1].startedAt))) {
            pending.forEach((r, i) => bindings.set(r.key, { startedAt: r.startedAt, meta: found[i] }))
          }
        } catch { /* No assignment from a failed enumeration. */ }
      }
      unresolved = new Map([...active].filter(([key]) => !bindings.has(key)))
      for (const r of requests) {
        const b = bindings.get(r.key)
        const snap = b && observe(home, b, now)
        if (b && snap) b.snapshot = snap
        const t = snap?.track
        if (!t || now - t.latest > STALE) {
          results.set(r.key, { latest: r.startedAt,
            activity: { act: 'ponder', task: null, computer: 0, helpers: [], born: 0 } })
          continue
        }
        const act = t.until && now >= t.until ? (t.active ? 'think' : 'idle') : t.act
        results.set(r.key, { latest: t.latest, activity: {
          act, task: act === 'idle' || act === 'sleep' ? null : t.task,
          computer: t.computer, helpers: [], born: 0, spent: act === 'spent' ? t.spent : undefined,
        } })
      }
      return results
    },
  }
}
