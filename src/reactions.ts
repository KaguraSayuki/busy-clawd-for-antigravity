import type { Doing, Reaction } from './types'

type ClipKind = Reaction['kind'] | 'fold'
type Clip = { kind: ClipKind; mini: boolean; handoff?: true }
const FPS = 30
const LENGTH = 4 * FPS

const STILL_POSE: Record<ClipKind, number> = {
  fold: 1.03,
  summary: 2.95,
  oops: 1.05,
  shield: 1.68,
  fixed: 1.8,
  blueprint: 2.25,
  review: 1.85,
  checklist: 1.95,
  artifact: 1.9,
  easel: 2.35,
  shutter: 2.2,
  nuzzle: 1.75,
  peek: 1.75,
}

// One independent timeline per desk. Polls re-send the last few results;
// an increasing event id lets a burst queue once without restarting a pose.
export class Reactions {
  private seen = 0
  private turn?: number
  private pressing = false
  private current?: Clip
  private since = 0
  private queue: Clip[] = []

  clear() {
    this.current = undefined
    this.queue = []
  }

  update(state: Doing, step: number) {
    const events = state.reactions?.filter(e => e.id > this.seen) ?? []
    if (events.length) this.seen = events.at(-1)!.id
    if (state.computer !== this.turn) {
      this.clear()
      this.pressing = false
      this.turn = state.computer
    }
    const compact = state.act === 'compact'
    const wasPressing = this.pressing
    this.pressing = compact
    if (state.question || ['idle', 'pause', 'lost', 'spent', 'sleep', 'stuck'].includes(state.act)) {
      this.clear()
      return
    }
    // The worker reserves one clip per handoff before a waiting desk sleeps.
    // Play those results in order ahead of ordinary poses, even before done.
    const handoff = (c: Clip) => c.kind === 'nuzzle' || c.handoff === true
    if (state.act === 'done' || events.some(handoff) || (this.current && handoff(this.current))) {
      const pending = [...this.queue, ...events]
      this.queue = pending.filter(handoff)
      if (!this.current || !handoff(this.current)) {
        this.current = this.queue.shift()
        this.since = step
      }
      // Apply the existing two-slot limit only to ordinary outcomes.
      if (state.act !== 'done') this.queue.push(...pending.filter(c => !handoff(c)).slice(-2))
      return
    }
    if ((compact && state.isCompacted) || events.some(e => e.kind === 'summary')) {
      if (!wasPressing || this.current?.kind === 'fold' || events.some(e => e.kind === 'summary')) {
        const phase = this.current?.kind === 'fold' ? (step - this.since) % (5 * FPS) : 0
        this.since = step - (phase < 4 * FPS ? Math.min(phase, 66) : 0)
        this.current = { kind: 'summary', mini: false }
        this.queue = []
      }
      return
    }
    if (compact) {
      if (this.current?.kind !== 'fold') {
        this.current = { kind: 'fold', mini: false }
        this.since = step
        this.queue = []
      }
      return
    }
    if (this.current?.kind === 'fold') this.clear()
    // A peek has one clip before a waiting desk sleeps. Give it that
    // window ahead of other ordinary poses, after real handoffs, done and compaction.
    const peek = state.shell === 'running' && events.find(e => e.kind === 'peek')
    if (peek) {
      this.current = peek
      this.since = step
      this.queue = [...this.queue, ...events].filter(c => c.kind !== 'peek').slice(-2)
      return
    }
    for (const event of events) {
      if (event.kind === 'peek' && state.shell && state.shell !== 'running') continue
      if (!this.current) {
        this.current = event
        this.since = step
      } else {
        // Keep the first impact and the latest outcome, without accumulating
        // a long backlog when a build fails several times in one flush.
        this.queue = [...this.queue.slice(-1), event]
      }
    }
  }

  frame(step: number, still: boolean) {
    if (!this.current) return
    if (this.current.kind !== 'fold' && step - this.since >= LENGTH) {
      this.current = this.queue.shift()
      this.since = step
      if (!this.current) return
    }
    const { kind, mini } = this.current
    return { kind, mini, time: still ? STILL_POSE[kind] : (step - this.since) / FPS }
  }
}
