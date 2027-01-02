import { closeSync, fstatSync, readSync, readdirSync } from 'node:fs'
import { openChecked, plainDirectory, plainFile } from './checked-reader.ts'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { CommandResults } from './command-results.ts'
import {
  createExternalGuestWatcher,
  detectExternalAgentCommand,
  externalAgentExitIsDirect,
  type ExternalGuestRequest,
} from './external-guest.ts'
import { receiptReader, sinceMarker } from './receipts.ts'
import type { Act, Activity, Cut, Desk, Doing, Mail, OwnWork, Reaction, Shell, Spent } from './types'

export type WatchOptions = {
  home?: string
  brains?: readonly string[]
  codexHome?: string
  claudeHome?: string
  grokHome?: string
  dshHome?: string
  data?: string
  session?: string
  // Desktop controls stay in memory. Conversation IDs never cross the WebKit bridge.
  pinCurrent?: () => boolean
  parallel?: () => boolean
  pendingMs?: number
}

const POLL = 350
const STALE = 10 * 60_000
const MAX_SLEEP = 12 * 60 * 60_000
const FINISH_SCAN_MS = 10_000
const MAX_UNREAD = 6
const SLEEP_TAIL = 64 * 1024
const TAIL = 512 * 1024
const MAX_ACTIVE = 48
// A spawn is a useful provisional signal until its child log arrives. A child
// doing real work stays visible longer, even while its parent is quiet.
const SPAWN_GRACE = 30_000
const HELPER_FRESH = 120_000
const FINISH_MS = 4400
const SHELL_RESULT_MS = 5500

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Only the outer message envelope identifies a sender. The body may quote another message.
// Accept the wire preamble only with its opening tag. Prose introducing a
// quoted record must never grant that record ownership of a task.
const MESSAGE_PREAMBLE_RE = /^The following is a <SYSTEM_MESSAGE> not actually sent by the user\. It is provided by the system as important information to pay attention to\.[ \t]*\r?\n\s*(?=<SYSTEM_MESSAGE>)/i
const MESSAGE_RE = /^(?:<SYSTEM_MESSAGE>\s*)?(?:\[Message\][ \t]+)?(?:timestamp=\S+[ \t]+)?sender=(\S+)[ \t]+(?:priority=\S+[ \t]+)?content=/i
function messageEnvelope(content: string) {
  const text = content.trimStart().replace(MESSAGE_PREAMBLE_RE, '')
  const envelope = MESSAGE_RE.exec(text)
  return { sender: envelope?.[1], body: text.slice(envelope?.[0].length ?? 0) }
}
function agentSender(content: string) {
  const id = messageEnvelope(content).sender
  return id && UUID_RE.test(id) ? id : undefined
}
const SUBAGENT_ID_RE = /"conversationId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i
const BG_TASK_ID_RE = /^(?:Created At:[ \t]*([^\r\n]+)\r?\n)?Tool is running as a background task with task id:[ \t]*([0-9a-f-]+\/task-\d+)[ \t]*(?=\r?\n|$)/i
const TIMER_TASK_DESC_RE = /^\r?\nTask Description:[ \t]*(?:Timer|Cron):/i
const BG_TASK_DONE_RE = /^Task id "([0-9a-f-]+\/task-\d+)" (finished|was cancel(?:ed|led)) with result:/i
const BG_TASK_SENDER_RE = /^[0-9a-f-]+\/task-\d+$/i
const HEARTBEAT_RE = /^(?:Background command is )?still running\b/i
const EXIT_CODE_RE = /^Command exited with code (-?\d+)\.?$/i
const TRUNCATED_HEADER_RE = /^The tool's output was truncated due to being too long\./
const PREVIEW_HEADER_RE = /^Here is a preview\b.*:$/
const DURATION_HEADER_RE = /^Duration:\s*\S+/
const OUTPUT_SECTION_RE = /^Command output:$/i
const CLIP_MS = 4 * 1000
let invocation = 0

function taskStart(row: Fields, owner: string) {
  const status = str(row.status)
  if (status !== 'RUNNING' && status !== 'DONE' && status !== '') return
  if (row.exit_code != null) return
  const text = str(row.content).trimStart()
  const m = BG_TASK_ID_RE.exec(text)
  if (!m || !m[2].startsWith(owner + '/task-')) return
  if (m[1] && !Number.isFinite(Date.parse(m[1]))) return
  // Antigravity runs `schedule` timers/crons as background tasks whose wakeups carry
  // only the scheduled prompt; `t.sleep` tracks them separately from shell jobs.
  if (TIMER_TASK_DESC_RE.test(text.slice(m[0].length))) return
  return m[2]
}

function taskNotice(row: Fields) {
  const { sender, body } = messageEnvelope(str(row.content))
  if (sender && !BG_TASK_SENDER_RE.test(sender)) return
  const match = BG_TASK_DONE_RE.exec(body)
  if (!match || (sender && sender !== match[1])) {
    if (sender) return { id: sender, kind: 'progress' as const, heartbeat: HEARTBEAT_RE.test(body) }
    return
  }
  if (row.status === 'RUNNING') return { id: match[1], kind: 'progress' as const, heartbeat: false }
  const rawLines = body.slice(match[0].length).split(/\r?\n/).map(s => s.trim())
  // Scan only the structured header before `Command output:` so untrusted stdout
  // can neither forge an exit code nor invalidate a real exit line.
  const header: string[] = []
  for (const line of rawLines) {
    if (OUTPUT_SECTION_RE.test(line)) break
    if (line) header.push(line)
  }
  let idx = 0
  if (idx < header.length && TRUNCATED_HEADER_RE.test(header[idx])) {
    idx++
    if (idx < header.length && PREVIEW_HEADER_RE.test(header[idx])) idx++
  }
  if (idx < header.length && DURATION_HEADER_RE.test(header[idx])) idx++
  const rest = header.slice(idx)
  const codes = rest.map(s => EXIT_CODE_RE.exec(s)).filter((m): m is RegExpExecArray => !!m)
  const canceled = match[2].toLowerCase() !== 'finished'
  const code = !canceled && codes.length === 1 && EXIT_CODE_RE.test(rest[0] ?? '') ? Number(codes[0][1]) : undefined
  const nonzero = codes.some(m => Number(m[1]) !== 0)
  return { kind: 'finished' as const, id: match[1], code, nonzero, canceled, summary: rest[0] ?? '' }
}

function outcome(status: string, exit: number | undefined, guest: boolean, summary = ''): Exclude<Shell, 'running'> {
  if (status === 'CANCELED' || status === 'RUNNING') return 'stopped'
  if (status === 'ERROR' || (exit !== undefined && exit !== 0)) return 'failed'
  if (exit === 0) return 'completed'
  if (/timed out|killed|canceled|cancelled|abort/i.test(summary)) return 'stopped'
  if (/failed|error/i.test(summary)) return 'failed'
  return guest ? 'stopped' : 'completed'
}

export function brainRoots(home?: string): string[] {
  const custom = home || process.env.ANTIGRAVITY_HOME
  if (custom) return [join(resolve(custom), 'brain')]
  const base = join(homedir(), '.gemini')
  return [
    join(base, 'antigravity', 'brain'),
    join(base, 'antigravity-ide', 'brain'),
    join(base, 'antigravity-cli', 'brain'),
  ]
}

// Only use a transcript's structural fields. Never forward prompt text, tool
// arguments, outputs, paths, tool names, reasoning, IDs or account data.
type Fields = Record<string, unknown>
const fields = (value: unknown): Fields => value && typeof value === 'object' ? value as Fields : {}
const str = (value: unknown) => typeof value === 'string' ? value : ''
const parse = (line: string): Fields => {
  try { return fields(JSON.parse(line)) } catch { return {} }
}

function unquote(value: unknown): string {
  const s = str(value).trim()
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      const decoded = JSON.parse(s)
      if (typeof decoded === 'string') return decoded
    } catch { /* keep raw */ }
  }
  return s
}

function parseNum(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const s = unquote(value)
  if (s && /^-?\d+(\.\d+)?$/.test(s)) {
    const n = Number(s)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function parseSteps(raw: unknown): unknown[] | undefined {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed
      if (typeof parsed === 'string') {
        const inner = JSON.parse(parsed)
        if (Array.isArray(inner)) return inner
      }
    } catch { /* ignore */ }
  }
  return undefined
}

type CallKind = OwnWork | 'team' | 'question' | 'sleep' | 'ignore'

const READ_TOOLS = new Set([
  'read_file', 'view_file', 'list_dir', 'grep_search', 'find_by_name',
  'read_resource', 'list_resources', 'read_url_content',
])
const CODE_TOOLS = new Set([
  'edit_file', 'write_file', 'replace_file_content', 'multi_replace_file_content', 'write_to_file',
])
const TEAM_TOOLS = new Set([
  'invoke_subagent', 'send_message', 'manage_subagents', 'define_subagent', 'run_workflow', 'swarm',
])
const IGNORE_TOOLS = new Set(['update_focus', 'update_steps', 'exit_plan_mode', 'enter_plan_mode'])

function classifyTool(name: string): CallKind {
  if (IGNORE_TOOLS.has(name)) return 'ignore'
  if (name === 'ask_question') return 'question'
  if (name === 'schedule') return 'sleep'
  if (name === 'search_web' || /browser/i.test(name)) return 'web'
  if (CODE_TOOLS.has(name)) return 'code'
  if (TEAM_TOOLS.has(name)) return 'team'
  if (READ_TOOLS.has(name) || /^(read|view|list|get|find|grep|search)_/.test(name)) return 'read'
  return 'command'
}

const WORK_RANK: Record<OwnWork | 'team', number> = {
  team: 1,
  reply: 1,
  read: 2,
  web: 3,
  command: 4,
  code: 5,
}

type Invocation = { since: number; activeAt?: number; command?: string; guest?: ExternalGuestRequest }
type OpenCall = Invocation & { isSchedule: boolean; isCommand: boolean; runCommand?: boolean }
type BgJob = Invocation
type Agent = { active: boolean; at: number; cut?: Cut }
type Track = {
  id: string; parent: string; root: string; offset: number; size: number; inode: number; mtime: number; latest: number
  lastStep: number
  activity: number; turn: number; prompted?: number; doneAt?: number
  active: boolean; act: Act; task: OwnWork | null; computer: number; until: number
  foreground?: boolean; spent?: Spent; cut?: Cut; compacted?: boolean
  openCalls: OpenCall[]
  guestEnds?: (ExternalGuestRequest & { endedAt: number })[]
  handoffUntil?: number
  peekUntil?: number
  peekChecks?: Map<number, { at: number; targets: BgJob[] }>
  waitingOnJobs?: boolean
  jobs?: Map<string, BgJob>
  shell?: Exclude<Shell, 'running'>
  shellUntil?: number
  question?: string
  sleep?: { id: string; until: number }
  agents: Map<string, Agent>
  mail: { id: number; way: Mail['way']; target?: string }[]
  reactions: Reaction[]
  commandResults: CommandResults
  doneSteps: number
  lastChecklistAt: number
}

function scheduleSleep(calls: unknown[], stepId: string, at: number, now: number): { id: string; until: number } | undefined {
  for (const raw of calls) {
    const call = fields(raw)
    if (str(call.name) !== 'schedule') continue
    const args = fields(call.args)
    const dur = parseNum(args.DurationSeconds)
    if (dur !== undefined && dur >= 5 && dur * 1000 <= MAX_SLEEP && at + dur * 1000 > now) {
      return { id: stepId, until: at + Math.round(dur * 1000) }
    }
  }
  return undefined
}

function errorAct(row: Fields) {
  const errText = str(row.error) || str(row.content)
  if (/RESOURCE_EXHAUSTED|quota|rate.?limit|usage limit|\b429\b/i.test(errText)) return 'spent'
  if (/attempt \d|No capacity|\b503\b|Unavailable|tls|timeout/i.test(errText)) return 'stuck'
  return 'lost'
}

function consume(t: Track, record: Fields, now: number, nextMail: () => number, nextReaction: () => number, limit: number, replayJob = false) {
  const type = str(record.type)
  if (!type) return
  const status = str(record.status)
  const stamp = Date.parse(str(record.created_at))
  const time = Number.isFinite(stamp) ? Math.min(stamp, now) : t.mtime
  const calls = Array.isArray(record.tool_calls) ? record.tool_calls : []
  const sleep = type === 'PLANNER_RESPONSE' && status === 'DONE' && calls.length > 0 && Number.isFinite(stamp) && stamp <= now
    ? scheduleSleep(calls, String(record.step_index ?? time), time, now)
    : undefined

  // A wakeup, user prompt, cancellation, error or new work cancels an older
  // scheduled sleep even during cold recovery (> STALE ago).
  if (t.sleep && !sleep) {
    const wakes = type === 'USER_INPUT' || type === 'SYSTEM_MESSAGE' || type === 'ERROR_MESSAGE' ||
      (type === 'PLANNER_RESPONSE' && (status === 'CANCELED' ||
        calls.some(raw => {
          const kind = classifyTool(str(fields(raw).name))
          return kind !== 'ignore' && kind !== 'sleep'
        })))
    if (wakes) delete t.sleep
  }

  // A file timestamp alone is insufficient evidence of a running turn.
  if (now - time > Math.max(STALE, limit) && !sleep && !replayJob) return

  t.latest = Math.max(t.latest, time)

  const retire = (item?: Invocation) => {
    if (item?.guest) (t.guestEnds ??= []).push({ ...item.guest, endedAt: time })
  }
  const clearForeground = () => {
    t.openCalls.forEach(retire)
    t.openCalls = []
    delete t.question
    delete t.foreground
  }
  const clearCalls = (keepJobs = false) => {
    clearForeground()
    delete t.handoffUntil
    delete t.peekUntil
    delete t.waitingOnJobs
    if (keepJobs && t.jobs?.size) return
    t.jobs?.forEach(retire)
    delete t.jobs
    delete t.shell
    delete t.shellUntil
  }
  const show = (act: Act, duration = 0, keepSleep = false) => {
    if (!keepSleep) delete t.sleep
    t.activity = time
    t.act = act
    t.until = duration ? time + duration : 0
    t.active = !['idle', 'pause', 'done', 'lost', 'spent'].includes(act)
    if (!t.active) clearCalls()
    if (t.active) {
      delete t.doneAt
      delete t.cut
      delete t.spent
    }
  }
  const work = (act: OwnWork | 'team', finished = false, keepSleep = false) => {
    if (act !== 'team') t.task = act
    show(act, finished ? 1800 : 0, keepSleep)
  }
  const agent = (id: string, state: string) => {
    state = state.toLowerCase()
    if (!id) return
    const cut = /fail|errored/.test(state) ? 'failed' : /shutdown|abort|closed|stopped/.test(state) ? 'stopped' : undefined
    if (t.agents.size >= 64) t.agents.delete(t.agents.keys().next().value ?? '')
    t.agents.set(id, {
      active: /^(started|running|pending_init|pendinginit|resumed|in_progress)$/.test(state),
      at: time,
      ...(cut && { cut }),
    })
  }
  const send = (way: Mail['way'], target?: string) => {
    if (now - time < 2500) t.mail = [...t.mail.slice(-3), { id: nextMail(), way, ...(target && { target }) }]
  }
  const react = (kind: Reaction['kind'], mini = false, handoff = false) => {
    if (now - time >= 2500) return
    const id = nextReaction()
    t.reactions.push({ id, kind, mini, ...(handoff && { handoff: true as const }) })
    if (handoff) t.handoffUntil = Math.max(t.handoffUntil ?? now, now) + CLIP_MS
    return id
  }

  switch (type) {
    case 'USER_INPUT': {
      t.turn = time
      t.prompted = time
      delete t.doneAt
      t.task = null
      t.computer = (t.computer + 1) % 5
      t.mail = []
      t.reactions = []
      t.commandResults = new CommandResults()
      t.doneSteps = 0
      t.lastChecklistAt = 0
      clearCalls(true)
      for (const [id, info] of t.agents) {
        if (info.active) t.agents.delete(id)
        else delete info.cut
      }
      delete t.compacted
      delete t.sleep
      delete t.question
      show('ponder')
      break
    }

    case 'PLANNER_RESPONSE': {
      if (status === 'CANCELED') {
        t.cut = 'stopped'
        show('pause', 15_000)
        break
      }
      if (status !== 'DONE' && status !== '') break
      if (calls.length > 0) {
        delete t.waitingOnJobs
        let strongest: OwnWork | 'team' | undefined
        let hasNonSleepWork = false
        for (const raw of calls) {
          const call = fields(raw)
          const name = str(call.name)
          if (!name) continue
          const args = fields(call.args)
          let kind = classifyTool(name)
          if (kind === 'sleep') {
            const dur = parseNum(args.DurationSeconds)
            if (dur === undefined || dur < 5 || dur * 1000 > MAX_SLEEP) {
              kind = 'command'
            }
          }
          const runCommand = name === 'run_command'
          const isCommand = runCommand || kind === 'command'
          const command = runCommand ? (unquote(args.CommandLine).trim() || undefined) : undefined
          const guestAgent = command ? detectExternalAgentCommand(command) : undefined
          const guest = guestAgent ? { key: String(++invocation), startedAt: time, agent: guestAgent } : undefined
          if (t.openCalls.length < 128) t.openCalls.push({ isSchedule: name === 'schedule', isCommand, runCommand, command, guest, since: time })
          if (runCommand) t.foreground = true
          if (kind === 'question') t.question = 'ask'
          if (name === 'send_message') {
            const recipient = unquote(args.Recipient)
            if (UUID_RE.test(recipient)) send('out', recipient)
          } else if (name === 'manage_task') {
            const action = unquote(args.Action).toLowerCase()
            const tid = unquote(args.TaskId)
            if (action === 'kill') {
              retire(t.jobs?.get(tid))
              if (tid && t.jobs?.delete(tid)) {
                // A stop belongs to the whole batch, even if a sibling succeeds later.
                if (t.shell !== 'failed') t.shell = 'stopped'
                if (!t.jobs.size) {
                  const batch = t.commandResults.finish({}, 'stopped', time, true, true)
                  if (batch === 'oops' || batch === 'shield') react(batch, true, true)
                  delete t.jobs
                  delete t.waitingOnJobs
                  delete t.peekUntil
                  t.shellUntil = time + SHELL_RESULT_MS
                }
              }
            } else if (t.jobs?.size && (action === 'list' || (action === 'status' && tid && t.jobs.has(tid)))) {
              const id = react('peek')
              if (id !== undefined) {
                // Preserve the targets at the call, before a later row can
                // replace them. This poll may still refresh their CLI clocks.
                const targets = action === 'list' ? [...t.jobs.values()] : [t.jobs.get(tid)!]
                const checks = t.peekChecks ??= new Map()
                checks.set(id, { at: time, targets })
              }
            }
          }
          // Antigravity-exclusive tool triggers
          if (name === 'exit_plan_mode') {
            react('blueprint')
          } else if (name === 'enter_plan_mode') {
            react('review')
          } else if (name === 'update_steps') {
            const steps = parseSteps(args.steps)
            if (steps && steps.length >= 2) {
              const doneCount = steps.filter(s => str(fields(s).status) === 'done').length
              if (doneCount > t.doneSteps) {
                t.doneSteps = doneCount
                if (time - t.lastChecklistAt >= 4000 || doneCount === steps.length) {
                  t.lastChecklistAt = time
                  react('checklist')
                }
              }
            }
          } else if ((name === 'write_file' || name === 'edit_file' || name === 'write_to_file') && args.ArtifactMetadata !== undefined) {
            react('artifact')
          } else if (name === 'invoke_subagent') {
            const subType = unquote(args.TypeName).toLowerCase()
            if (subType === 'image-generator') react('easel')
            else if (subType === 'browser') react('shutter')
          }

          if (kind !== 'ignore' && kind !== 'question' && kind !== 'sleep') {
            hasNonSleepWork = true
            if (!strongest || WORK_RANK[kind] > WORK_RANK[strongest]) strongest = kind
          }
        }
        if (sleep) {
          if (strongest) work(strongest, false, true)
          else show('think', 0, true)
          t.sleep = sleep
        } else if (strongest) {
          work(strongest, false, !hasNonSleepWork)
        } else {
          if (!(t.until > time && (t.act === 'compact' || t.act === t.task))) {
            show(t.task ? 'think' : 'ponder', 0, !!t.sleep)
          }
        }
      } else {
        // Final reply without tool calls ends the turn (preserve active sleep timer and running background tasks).
        if (!t.spent && !t.cut) {
          const activeSleep = t.sleep && now < t.sleep.until ? t.sleep : undefined
          if (t.jobs?.size) {
            // Sleep is a projection of waiting after turn end, never a second source of liveness.
            clearForeground()
            show('think', 0, !!activeSleep)
            t.waitingOnJobs = true
          } else {
            show('done', Math.max(FINISH_MS, (t.handoffUntil ?? 0) - time), !!activeSleep)
            if (activeSleep) t.sleep = activeSleep
            else t.doneAt = time
          }
        }
      }
      break
    }

    case 'GENERIC': {
      const popped = t.openCalls.shift()
      delete t.question
      if (!t.openCalls.some(c => c.isCommand)) delete t.foreground
      const content = str(record.content)
      if (content.includes('Created the following subagent')) {
        const match = SUBAGENT_ID_RE.exec(content)
        if (match) agent(match[1], 'started')
      }
      const jobId = popped?.isSchedule ? undefined : taskStart(record, t.id)
      if (jobId) {
        if (!t.jobs) {
          t.jobs = new Map()
          delete t.shell
          delete t.shellUntil
          t.commandResults.resetBatch()
        }
        if (t.jobs.size < 64 || t.jobs.has(jobId)) {
          t.jobs.set(jobId, { since: time, command: popped?.command, guest: popped?.guest })
        }
      } else if (popped?.runCommand) {
        retire(popped)
        const exitCode = parseNum(record.exit_code)
        const result = outcome(status, exitCode, !!popped.guest)
        if (result === 'failed' && !t.jobs) {
          t.shell = 'failed'
          t.shellUntil = time + SHELL_RESULT_MS
        }
        const kind = t.commandResults.finish({ command: popped.command }, result, time, false, true)
        if (popped.guest && result === 'completed') {
          if (externalAgentExitIsDirect(popped.command!)) react('nuzzle', false, true)
        } else if (kind) react(kind, false, !!popped.guest)
      } else {
        const exitCode = parseNum(record.exit_code)
        const failed = status === 'ERROR' || (exitCode !== undefined && exitCode !== 0)
        if (failed && (popped?.isCommand || exitCode !== undefined)) {
          t.shell = 'failed'
          t.shellUntil = time + SHELL_RESULT_MS
        }
      }
      if (t.active) {
        t.activity = time
        if (t.act !== 'compact') t.until = time + 1800
      }
      break
    }

    case 'SYSTEM_MESSAGE': {
      delete t.sleep
      const content = str(record.content)
      const notice = taskNotice(record)
      if (notice?.kind === 'progress') {
        const job = t.jobs?.get(notice.id)
        if (job && notice.heartbeat && Number.isFinite(stamp) && stamp <= now) {
          job.activeAt = Math.max(job.activeAt ?? job.since, time)
          t.activity = Math.max(t.activity, time)
        }
        break
      }
      if (notice) {
        const taskId = notice.id
        const job = t.jobs?.get(taskId)
        if (job && t.jobs) {
          retire(job)
          t.jobs.delete(taskId)
          t.activity = time
          const explicit = parseNum(record.exit_code)
          const conflict = (explicit === 0 && notice.nonzero) ||
            (explicit !== undefined && notice.code !== undefined && explicit !== notice.code)
          const code = 'exit_code' in record ? explicit : notice.code
          const result = outcome(notice.canceled ? 'CANCELED' : conflict ? 'ERROR' : status, code, !!job.guest, notice.summary)
          if (result === 'failed' || !t.shell || t.shell === 'completed') t.shell = result
          const last = t.jobs.size === 0
          if (job.guest) {
            // Report this invocation independently. Flush an earlier ordinary batch once.
            const kind = t.commandResults.finish({ command: job.command }, result, time, false, true)
            if (last) {
              const batch = t.commandResults.finish({}, 'stopped', time, true, true)
              if (batch && (batch !== 'fixed' || t.shell === 'completed')) react(batch, true, true)
            }
            if (result === 'completed' && externalAgentExitIsDirect(job.command!)) react('nuzzle', false, true)
            else if (result === 'failed' && kind) react(kind, true, true)
          } else {
            const kind = t.commandResults.finish({ command: job.command }, result, time, true, last)
            if (kind && (kind !== 'fixed' || t.shell === 'completed')) react(kind, true)
          }
          if (last) {
            delete t.jobs
            delete t.waitingOnJobs
            delete t.peekUntil
            t.shellUntil = time + SHELL_RESULT_MS
          }
        }
        break
      }
      // Notification bodies and command outputs cannot trigger unrelated poses.
      if (content.includes('[plan review]') || content.includes('[plan review due]')) {
        react('review')
        if (!t.active) show('ponder')
      }
      if (content.includes('BROWSER_HOST_FACTS')) react('shutter')
      if (agentSender(content)) {
        if (t.active) {
          send('in')
          if (t.act === 'ponder') show('think')
        } else {
          // Subagent initial prompt (step 0) or subagent reply waking an inactive parent.
          show('ponder')
        }
      } else if (!t.active && t.turn > 0) {
        t.activity = time
      }
      break
    }

    case 'ERROR_MESSAGE': {
      const act = errorAct(record)
      if (act === 'spent') {
        t.spent = { how: 'slump', from: time, isAtDesk: !!t.task }
        show('spent', STALE)
      } else if (act === 'stuck') {
        show('stuck', 15_000)
      } else {
        t.cut = 'failed'
        show('lost', 15_000)
      }
      break
    }

    case 'CHECKPOINT': {
      t.compacted = true
      show('compact', 4000)
      react('summary')
      break
    }
  }
}

type Discovered = { path: string; id: string; root: string; mtime: number; size: number }

// Scan Antigravity brain directories. No symlink following, no writes, no persistent FDs.
function discover(roots: readonly string[], since: number): Discovered[] {
  const out: Discovered[] = []
  for (const root of roots) {
    try {
      if (!plainDirectory(root)) continue
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || !UUID_RE.test(entry.name)) continue
        const path = join(root, entry.name, '.system_generated', 'logs', 'transcript.jsonl')
        const stat = plainFile(dirname(root), path)
        if (stat?.isFile() && stat.mtimeMs >= since) {
          out.push({ path, id: entry.name, root, mtime: stat.mtimeMs, size: stat.size })
        }
      }
    } catch { /* Missing, private or concurrently cleaned up. Try again next scan. */ }
  }
  return out
}

// Keep live updates, recovery and unread scans on the same complete, strictly ordered rows.
function transcriptRows(buf: Buffer, pos = 0, lastStep = -1) {
  const rows: Fields[] = []
  for (let end; (end = buf.indexOf(10, pos)) !== -1; pos = end + 1) {
    const line = buf.toString('utf8', pos, end).trim()
    if (!line) continue
    const row = parse(line)
    const step = parseNum(row.step_index)
    if (step !== undefined) {
      if (step <= lastStep) continue
      lastStep = step
    }
    rows.push(row)
  }
  return { rows, pos, lastStep }
}

// A recent heartbeat justifies replaying an older launch inside the same bounded tail.
// An unfinished waiting reply must never become unread merely because its track aged out.
function pendingTasks(rows: Fields[], owner: string) {
  const jobs = new Map<string, number>()
  const openSchedule: boolean[] = []
  for (const row of rows) {
    if (row.type === 'USER_INPUT') {
      openSchedule.length = 0
    } else if (row.type === 'GENERIC') {
      const isSchedule = openSchedule.shift() === true
      const id = isSchedule ? undefined : taskStart(row, owner)
      if (id) jobs.set(id, -Infinity)
    } else if (row.type === 'SYSTEM_MESSAGE') {
      const msg = taskNotice(row)
      if (msg?.kind === 'finished') jobs.delete(msg.id)
      else if (msg?.heartbeat && jobs.has(msg.id)) {
        const stamp = Date.parse(str(row.created_at))
        if (Number.isFinite(stamp)) jobs.set(msg.id, stamp)
      }
    } else if (row.type === 'ERROR_MESSAGE' && errorAct(row) !== 'stuck') {
      openSchedule.length = 0
      jobs.clear()
    } else if (row.type === 'PLANNER_RESPONSE') {
      const status = str(row.status)
      if (status === 'CANCELED') {
        openSchedule.length = 0
        jobs.clear()
      } else if (status === 'DONE' || status === '') {
        if (Array.isArray(row.tool_calls) && row.tool_calls.length > 0) {
          for (const raw of row.tool_calls) {
            const call = fields(raw)
            const name = str(call.name)
            if (!name) continue
            const args = fields(call.args)
            // Cron and out-of-range timers still own their FIFO slots.
            if (openSchedule.length < 128) openSchedule.push(name === 'schedule')
            if (name !== 'manage_task') continue
            if (unquote(args.Action).toLowerCase() === 'kill') jobs.delete(unquote(args.TaskId))
          }
        } else {
          openSchedule.length = 0
        }
      }
    }
  }
  return jobs
}

// Both discovery paths need the same complete identity record. Retry a
// long first line within the existing tail budget. Defer partial writes,
// but still allow tail recovery when the first line exceeds that budget.
function firstRecord(read: (offset: number, max: number) => Buffer, size: number) {
  let first = read(0, 32 * 1024)
  if (!first.includes(10) && first.length < size) first = read(0, TAIL)
  const end = first.indexOf(10)
  if (end < 0 && size <= TAIL) return
  const line = (end < 0 ? first : first.subarray(0, end)).toString('utf8').trim()
  return line ? parse(line) : undefined
}

type FinishCache = Map<string, { mtime: number; size: number; doneAt: number | undefined }>
function lastFinish(root: string, path: string, mtime: number, size: number, cache: FinishCache): number | undefined {
  const cached = cache.get(path)
  if (cached && cached.mtime === mtime && cached.size === size) return cached.doneAt

  let doneAt: number | undefined
  let fd: number | undefined
  try {
    fd = openChecked(dirname(root), path)
    const stat = fstatSync(fd)
    const readChunk = (offset: number, max: number) => {
      const len = Math.max(0, Math.min(max, stat.size - offset))
      if (!len) return Buffer.alloc(0)
      const buf = Buffer.allocUnsafe(len)
      return buf.subarray(0, readSync(fd!, buf, 0, len, offset))
    }
    const meta = firstRecord(readChunk, stat.size)
    if (!meta) return
    const isSubagent = str(meta.type) === 'SYSTEM_MESSAGE' && !!agentSender(str(meta.content))
    if (!isSubagent && stat.size > 0) {
      const tailOffset = Math.max(0, stat.size - TAIL)
      const tail = readChunk(tailOffset, TAIL)
      const skip = tailOffset && readChunk(tailOffset - 1, 1)[0] !== 10 ? tail.indexOf(10) + 1 : 0
      const { rows } = transcriptRows(tail, skip)
      const owner = basename(dirname(dirname(dirname(path))))
      const rec = rows.at(-1)
      if (rec?.type === 'PLANNER_RESPONSE' && !pendingTasks(rows, owner).size) {
        const status = str(rec.status)
        const calls = Array.isArray(rec.tool_calls) ? rec.tool_calls : []
        const stamp = Date.parse(str(rec.created_at))
        if ((status === 'DONE' || !status) && !calls.length && Number.isFinite(stamp)) doneAt = stamp
      }
    }
  } catch {
    cache.delete(path)
    return undefined
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd) } catch { /* ignore */ }
    }
  }

  if (cache.size >= 256 && !cached) cache.delete(cache.keys().next().value!)
  cache.set(path, { mtime, size, doneAt })
  return doneAt
}

function sleeping(t: Track, now: number) {
  return !!t.sleep && now < t.sleep.until
}

function pending(t: Track, now: number) {
  return sleeping(t, now) || (t.active && (t.openCalls.length > 0 || !!t.foreground || !!t.jobs))
}

function fresh(t: Track, now: number, limit: number) {
  if (t.sleep) return now < t.sleep.until
  return t.active && now - t.activity <= (pending(t, now) ? limit : HELPER_FRESH)
}

function update(
  path: string,
  id: string,
  root: string,
  previous: Track | undefined,
  now: number,
  nextMail: () => number,
  nextReaction: () => number,
  limit: number,
) {
  const info = plainFile(dirname(root), path)
  if (!info?.isFile()) return
  const old = now - info.mtimeMs > Math.max(STALE, limit)
  const recover = !previous && old
  if (old && previous &&
      !(previous.inode === info.ino && pending(previous, now))) return
  if (previous && previous.size === info.size && previous.inode === info.ino && previous.mtime === info.mtimeMs) return previous
  const fd = openChecked(dirname(root), path)
  try {
    const { size, mtimeMs: mtime, ino: inode } = fstatSync(fd)
    const chunk = (offset: number, max = TAIL) => {
      const len = Math.max(0, Math.min(max, size - offset))
      if (!len) return Buffer.alloc(0)
      const buf = Buffer.allocUnsafe(len)
      return buf.subarray(0, readSync(fd, buf, 0, len, offset))
    }
    const tail = recover ? chunk(Math.max(0, size - SLEEP_TAIL), SLEEP_TAIL) : undefined
    if (tail && !tail.includes('"schedule"')) return

    let t = previous
    const reset = !t || t.inode !== inode || size < t.size
    if (reset || !t) {
      const meta = firstRecord(chunk, size)
      if (!meta) return
      let parent = ''
      if (str(meta.type) === 'SYSTEM_MESSAGE') {
        parent = agentSender(str(meta.content)) ?? ''
      }
      t = {
        id, parent, root, offset: 0, size, inode, mtime, latest: 0, lastStep: -1,
        turn: 0, activity: 0, active: false, act: 'idle', task: null, computer: 0, until: 0,
        openCalls: [], agents: new Map(), mail: [], reactions: [], commandResults: new CommandResults(),
        doneSteps: 0, lastChecklistAt: 0,
      }
    }
    t.mtime = mtime
    t.size = size
    const start = Math.max(0, size - (tail?.length ?? TAIL))
    const offset = Math.max(t.offset, start)
    const buf = tail ? tail.subarray(offset - start) : chunk(offset)
    let pos = 0
    if (offset > t.offset && chunk(offset - 1, 1)[0] !== 10) {
      const nl = buf.indexOf(10)
      pos = nl === -1 ? buf.length : nl + 1
    }
    const replay = transcriptRows(buf, pos, t.lastStep)
    const replayJob = reset && !recover && [...pendingTasks(replay.rows, id).values()]
      .some(at => at <= now && now - at <= limit)
    const previousId = t.reactions.at(-1)?.id ?? 0
    t.reactions = t.reactions.slice()
    for (const row of replay.rows) consume(t, row, now, nextMail, nextReaction, limit, replayJob)
    // Preserve every new handoff through its first delivery, plus the existing four-result history.
    t.reactions = t.reactions.filter((r, i, list) => i >= list.length - 4 || (r.handoff && r.id > previousId))
    t.lastStep = replay.lastStep
    t.offset = offset + replay.pos
    if (recover && !sleeping(t, now)) return
    return t
  } finally { closeSync(fd) }
}

type Root = Pick<Track, 'id' | 'root' | 'latest' | 'mtime' | 'turn' | 'prompted' | 'doneAt' | 'activity' | 'agents' | 'mail' | 'reactions' | 'active' | 'act' |
  'until' | 'task' | 'question' | 'computer' | 'compacted' | 'openCalls' | 'jobs' | 'shell' | 'spent' | 'sleep' | 'handoffUntil' | 'peekUntil' | 'waitingOnJobs'>

function crew(root: Root, children: Track[], now: number, limit: number) {
  const agents = new Map(root.agents)
  for (const [id, info] of agents) {
    if (info.active && now - info.at > SPAWN_GRACE) agents.delete(id)
  }
  let lastWork = 0
  for (const child of children) {
    const priorTurn = root.act === 'done' ? child.activity <= root.activity : child.activity < root.turn
    if (!child.activity || (priorTurn && !pending(child, now))) continue
    const event = agents.get(child.id)
    if (event && !event.active && event.at >= child.activity) continue
    const active = fresh(child, now, limit)
    agents.set(child.id, { active, at: child.activity, ...(child.cut && { cut: child.cut }) })
    if (active) lastWork = Math.max(lastWork, child.activity)
  }
  const live = root.active || sleeping(root as Track, now) || ((root.act === 'idle' || root.act === 'done') && !!lastWork)
  const rank = !live ? 0 : lastWork ? 3 : [...agents.values()].some(info => info.active) ? 2 : 1
  return { root, agents, rank, latest: Math.max(root.latest, lastWork) }
}

function select(all: Track[], options: WatchOptions, now: number, current: string, limit: number) {
  const byId = new Map(all.map(t => [t.id, t]))
  const children = new Map<string, Track[]>()
  const roots: Root[] = []
  for (const t of all) {
    if (options.session ? t.id === options.session : !t.parent) roots.push(t)
    if (!t.parent) continue
    const group = children.get(t.parent) ?? []
    group.push(t)
    children.set(t.parent, group)
  }
  for (const [id, group] of children) {
    if (byId.has(id) || (options.session && options.session !== id)) continue
    const child = group.find(c => {
      const parentTrack = byId.get(c.parent)
      const nested = !!parentTrack?.parent
      return !nested && fresh(c, now, limit)
    })
    if (!child) continue
    roots.push({
      id, root: child.root, latest: 0, mtime: 0, turn: 0, activity: 0, agents: new Map(), mail: [], reactions: [],
      active: true, act: 'team', until: 0, task: null, computer: 0, openCalls: [],
    })
  }
  const ranked = roots
    .map(t => crew(t, children.get(t.id) ?? [], now, limit))
    .sort((a, b) => Number(b.rank > 0) - Number(a.rank > 0) ||
      (a.rank > 0 ? (b.root.prompted ?? 0) - (a.root.prompted ?? 0) : 0) ||
      b.rank - a.rank ||
      (a.rank === 3 ? Number(b.root.id === current) - Number(a.root.id === current) : 0) ||
      b.latest - a.latest || b.root.mtime - a.root.mtime)
  return { ranked, children }
}

const idle = (): Doing => ({ act: 'idle', task: null, computer: 0, helpers: [], born: 0 })

/** Read recent Antigravity transcripts and return a function to stop polling. */
export function watch(options: WatchOptions, emit: (doing: Doing) => void): () => void {
  const roots = options.brains ? [...options.brains] : brainRoots(options.home)
  const limit = Math.max(HELPER_FRESH, Math.min(60 * 60_000, options.pendingMs ?? HELPER_FRESH))
  const since = sinceMarker(options.data)
  const readReceipt = receiptReader()
  const externalGuest = createExternalGuestWatcher({
    codexHome: options.codexHome,
    claudeHome: options.claudeHome,
    grokHome: options.grokHome,
    dshHome: options.dshHome,
  })
  const finishCache: FinishCache = new Map()
  let pinned = ''
  const tracks = new Map<string, Track>()
  const metaByPath = new Map<string, { id: string; root: string }>()
  const ids = new Map<string, number>()
  const seats = new Map<string, { seat: number; fromWork: boolean }>()
  const seenWorking = new Set<string>()
  const recentFinishes = new Map<string, { root: string; doneAt: number }>()
  let nextSeat = 0
  let born = 0, mail = 0, reaction = 0, lastScan = 0, lastFinishScan = 0, previous = '', current = ''
  const nextMail = () => ++mail
  const nextReaction = () => ++reaction
  const number = (key: string) => {
    if (!ids.has(key)) {
      if (ids.size >= 512) ids.delete(ids.keys().next().value ?? '')
      ids.set(key, ++born)
    }
    return ids.get(key)!
  }
  const poll = () => {
    const now = Date.now()
    const scan = now - lastScan >= 1750
    const lookback = !lastScan ? MAX_SLEEP : Math.max(STALE, limit)
    let paths = [...tracks.keys()]
    if (scan) {
      lastScan = now
      const asleep = paths.filter(path => {
        const t = tracks.get(path)!
        return pending(t, now)
      })
      const recent = discover(roots, now - lookback).sort((a, b) => b.mtime - a.mtime).slice(0, MAX_ACTIVE)
      for (const item of recent) metaByPath.set(item.path, { id: item.id, root: item.root })
      paths = [...new Set([...asleep, ...recent.map(item => item.path)])].slice(0, MAX_ACTIVE)
      for (const [path, track] of tracks) {
        if (paths.includes(path)) continue
        if (paths.length < MAX_ACTIVE && pending(track, now)) paths.push(path)
        else { tracks.delete(path); metaByPath.delete(path) }
      }
    }
    if (options.parallel?.() && now - lastFinishScan >= FINISH_SCAN_MS) {
      lastFinishScan = now
      const finished = discover(roots, now - MAX_SLEEP).sort((a, b) => b.mtime - a.mtime).slice(0, MAX_ACTIVE)
      const seenIds = new Set<string>()
      for (const item of finished) {
        seenIds.add(item.id)
        const doneAt = lastFinish(item.root, item.path, item.mtime, item.size, finishCache)
        if (doneAt !== undefined) recentFinishes.set(item.id, { root: item.root, doneAt })
        else recentFinishes.delete(item.id)
      }
      for (const id of recentFinishes.keys()) {
        if (!seenIds.has(id)) recentFinishes.delete(id)
      }
    }
    for (const path of paths) {
      const meta = metaByPath.get(path)
      if (!meta) { tracks.delete(path); continue }
      try {
        const t = update(path, meta.id, meta.root, tracks.get(path), now, nextMail, nextReaction, limit)
        if (!t) { tracks.delete(path); continue }
        tracks.set(path, t)
      } catch {
        const old = tracks.get(path)
        if (!old || !pending(old, now) || !fresh(old, now, limit)) tracks.delete(path)
      }
    }
    // Check activity on every live invocation before expiring it.
    const items = (t: Track): Invocation[] => [...t.openCalls, ...(t.jobs?.values() ?? [])]
    const requests: ExternalGuestRequest[] = []
    const eligible = (t: Track) => options.session ? t.id === options.session : !t.parent
    for (const t of tracks.values()) {
      if (eligible(t) && t.active) for (const c of items(t)) if (c.guest) requests.push(c.guest)
    }
    // A short invocation may both start and finish between worker polls.
    const ended = [...tracks.values()].flatMap(t => {
      const closed = eligible(t) ? t.guestEnds ?? [] : []
      delete t.guestEnds
      return closed
    })
    const byCall = externalGuest.poll(requests, now, ended)
    const guestMap = new Map<string, { key: string; activity: Activity }[]>()
    for (const t of tracks.values()) {
      for (const c of items(t)) {
        if (!c.guest) continue
        const g = byCall.get(c.guest.key)
        if (g && g.latest > (c.activeAt ?? c.since)) {
          c.activeAt = g.latest
          t.activity = Math.max(t.activity, g.latest)
        }
      }
      // Check the lifetime at inspection time, including same-poll CLI
      // activity. A peek can delay a nap, never extend a real handoff.
      const checks = t.peekChecks
      if (checks) {
        delete t.peekChecks
        t.reactions = t.reactions.filter(event => {
          const check = checks.get(event.id)
          if (!check) return true
          if (!t.jobs?.size || !check.targets.some(c => check.at - (c.activeAt ?? c.since) <= limit)) return false
          if (t.active) t.peekUntil = Math.max(t.peekUntil ?? 0, now + CLIP_MS)
          return true
        })
      }
      const expired = (c: Invocation) => now - (c.activeAt ?? c.since) > limit
      for (const call of t.openCalls) {
        if (call.guest && expired(call)) delete call.guest
      }
      // Retain FIFO placeholders while another call is live. Release fully stale
      // batches so they cannot monopolize the bounded discovery list forever.
      if (t.openCalls.length && t.openCalls.every(expired)) {
        t.openCalls = []
        delete t.foreground
        delete t.question
        if (!t.jobs && !t.sleep && now - t.activity > limit) {
          t.active = false
          t.act = 'idle'
          t.until = 0
        }
      }
      if (t.jobs) {
        for (const [jobId, info] of t.jobs) {
          if (expired(info)) {
            t.jobs.delete(jobId)
            if (t.shell !== 'failed') t.shell = 'stopped'
          }
        }
        if (!t.jobs.size) {
          delete t.jobs
          delete t.waitingOnJobs
          delete t.peekUntil
          t.commandResults.resetBatch()
          t.shellUntil = now + SHELL_RESULT_MS
          if (!t.openCalls.length && !t.sleep && now - t.activity > limit) {
            t.active = false
            t.act = 'idle'
            t.until = 0
          }
        }
      }
      if (t.shellUntil && now >= t.shellUntil) { delete t.shell; delete t.shellUntil }
      if (t.sleep && now >= t.sleep.until) delete t.sleep
      if (!t.active || !eligible(t)) continue
      for (const c of items(t)) {
        const g = c.guest && byCall.get(c.guest.key)
        if (!g || !c.guest) continue
        const group = guestMap.get(t.id) ?? []
        group.push({ key: c.guest.key, activity: g.activity })
        guestMap.set(t.id, group)
      }
    }
    const all = [...tracks.values()].filter(t => now - t.latest <= STALE || (pending(t, now) && fresh(t, now, limit)))
    pinned = options.pinCurrent?.() ? (pinned || current) : ''
    const { ranked, children } = select(all, options, now, current, limit)
    const selected = pinned ? ranked.find(c => c.root.id === pinned) : ranked[0]
    current = selected?.root.id ?? ''
    const activity = ({ root, agents, rank }: ReturnType<typeof crew>): Doing => {
      let act = root.act
      if (root.until && now >= root.until) act = root.active ? 'think' : 'idle'
      if (!previous && act === 'done') {
        root.until = now
        act = 'idle'
      }
      if (!previous) {
        root.mail = []
        root.reactions = []
      }
      const helpers: number[] = []
      const tiny: { id: number; of: number }[] = []
      const cut: { id: number; how: Cut }[] = []
      for (const [key, info] of agents) {
        if (!info.active && !info.cut) continue
        const id = number(key)
        if (info.cut) cut.push({ id, how: info.cut })
        if (!info.active || rank < 2) continue
        helpers.push(id)
        for (const child of children.get(key) ?? []) {
          if (fresh(child, now, limit) && child.activity >= root.turn) tiny.push({ id: number(child.id), of: id })
        }
      }
      if (helpers.length && (act === 'think' || act === 'ponder' || act === 'idle' || act === 'done')) act = 'team'
      const isPersistent = !!root.sleep && now < root.sleep.until
      if (isPersistent) act = 'sleep'
      else if (root.jobs?.size && root.waitingOnJobs && !root.openCalls.length && !helpers.length && now >= Math.max(root.handoffUntil ?? 0, root.peekUntil ?? 0) && (act === 'think' || act === 'idle')) {
        // Waiting on a running background task-N after turn end: stay alive with the original Zzz nap animation (no halo).
        act = 'sleep'
      }
      const notes = root.mail.map(({ id, way, target }) => ({ id, way, ...(target && { to: number(target) }) }))
      return {
        act, task: act === 'idle' || act === 'sleep' ? null : root.task, computer: root.computer, born,
        ...(isPersistent && { persistent: true }),
        helpers: helpers.sort((a, b) => a - b), cut, tiny, mail: notes,
        ...(root.reactions.length && { reactions: root.reactions }),
        isCompacted: root.compacted,
        shell: root.jobs ? 'running' : root.shell, spent: act === 'spent' ? root.spent : undefined,
        ...(root.question && { question: true }),
      }
    }
    const doing = selected ? activity(selected) : idle()

    const appendGuests = (desks: Map<string, Desk>, hostId: string, hostSeat: number) => {
      for (const g of guestMap.get(hostId) ?? []) {
        const key = hostId + ':guest:' + g.key
        const seat = seats.get(key)?.seat ?? ++nextSeat
        seats.set(key, { seat, fromWork: true })
        desks.set(key, { ...g.activity, seat, guest: true, hostSeat })
      }
    }

    if (options.parallel?.()) {
      const rankedIds = new Set<string>()
      const candidates = new Map<string, { root: string; doneAt: number }>()
      for (const { root, rank } of ranked) {
        rankedIds.add(root.id)
        if (rank > 0) {
          seenWorking.add(root.id)
        } else if (root.doneAt !== undefined) {
          candidates.set(root.id, { root: root.root, doneAt: root.doneAt })
        }
      }
      for (const [id, info] of recentFinishes) {
        if (rankedIds.has(id) || candidates.has(id)) continue
        if (options.session && id !== options.session) continue
        candidates.set(id, info)
      }
      const unreadList: { id: string; doneAt: number }[] = []
      for (const [id, { root: brainRoot, doneAt }] of candidates) {
        if (doneAt < since) continue
        const receipt = readReceipt(brainRoot, id, now)
        const isUnread = receipt
          ? (receipt.markedUnread || receipt.viewMs < doneAt)
          : seenWorking.has(id)
        if (isUnread) unreadList.push({ id, doneAt })
      }
      unreadList.sort((a, b) => b.doneAt - a.doneAt)
      const unreadIds = new Set(unreadList.slice(0, MAX_UNREAD).map(u => u.id))

      const desks = new Map<string, Desk>()
      const add = (id: string, state: Doing, isUnread: boolean, fromWork: boolean) => {
        const seat = seats.get(id)?.seat ?? ++nextSeat
        seats.set(id, { seat, fromWork })
        desks.set(id, { ...state, seat, ...(isUnread && { unread: true }) })
        return seat
      }
      for (const group of ranked) {
        const { root, rank } = group
        const ending = !root.active && seats.get(root.id)?.fromWork && root.until > now &&
          (root.act === 'done' || now - root.activity < (root.act === 'spent' ? 12_000 : FINISH_MS))
        if (rank || ending) {
          const hostSeat = add(root.id, group === selected ? doing : activity(group), !rank && unreadIds.has(root.id), true)
          if (rank) appendGuests(desks, root.id, hostSeat)
        }
      }
      for (const id of unreadIds) {
        if (desks.has(id) || (options.session && id !== options.session)) continue
        add(id, idle(), true, false)
      }
      for (const id of seats.keys()) if (!desks.has(id)) seats.delete(id)
      if (!pinned) doing.desks = [...desks.values()].sort((a, b) => a.seat - b.seat)
      else if (desks.has(pinned)) {
        const host = desks.get(pinned)!
        doing.desks = [host, ...[...desks.values()].filter(d => d.guest && d.hostSeat === host.seat)]
      }
      if (!doing.desks?.length) delete doing.persistent
    } else if (selected && guestMap.has(selected.root.id)) {
      const desks = new Map<string, Desk>()
      const hostSeat = seats.get(selected.root.id)?.seat ?? ++nextSeat
      seats.set(selected.root.id, { seat: hostSeat, fromWork: true })
      desks.set(selected.root.id, { ...doing, seat: hostSeat })
      appendGuests(desks, selected.root.id, hostSeat)
      for (const id of seats.keys()) if (!desks.has(id)) seats.delete(id)
      doing.desks = [...desks.values()].sort((a, b) => a.seat - b.seat)
    } else {
      seats.clear()
    }
    if (selected && doing.desks?.some(d => d.guest)) doing.selectedSeat = seats.get(selected.root.id)?.seat
    const key = JSON.stringify(doing)
    if (previous !== key) {
      previous = key
      emit(doing)
    }
  }
  poll()
  const timer = setInterval(poll, POLL)
  return () => clearInterval(timer)
}
